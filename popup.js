"use strict";
const api = globalThis.browser ?? globalThis.chrome; // Firefox and Chrome
const $ = (id) => document.getElementById(id);
let rows = [];
let log = []; // every join / leave noticed between scans
let lastScan = 0;

const status = (msg) => { $("status").textContent = msg; };

async function runInWhatsApp(func) {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.startsWith("https://web.whatsapp.com/")) throw new Error("Open web.whatsapp.com in this tab first.");
  const [out] = await api.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func });
  if (out?.error) throw new Error(out.error.message || String(out.error)); // Firefox reports errors here
  if (!out?.result) throw new Error("No answer from WhatsApp Web. Reload the tab and try again.");
  return out.result;
}

function filtered() {
  const q = $("search").value.toLowerCase();
  const g = $("f-group").value, s = $("f-status").value, saved = $("f-saved").value;
  const min = Number($("f-multi").value), counts = groupCounts(rows);
  const shown = rows.filter((r) =>
    counts.get(r.key) >= min &&
    (!q || `${r.name} ${r.waName} ${r.phone} ${r.group}`.toLowerCase().includes(q)) &&
    (!g || r.groupId === g) &&
    (!s || (s === "current" ? r.status === "current"
      : s === "history" ? r.status === "was member" || r.status === "seen in history"
      : ["past", "left", "removed"].includes(r.status))) &&
    (!saved || r.saved === (saved === "yes")));
  // people in the most groups first, each person's rows together
  if (min > 1) shown.sort((a, b) => counts.get(b.key) - counts.get(a.key) || a.key.localeCompare(b.key));
  return shown;
}

function renderList() {
  const shown = filtered(), counts = groupCounts(rows);
  const numbers = new Set(shown.map((r) => r.phone).filter(Boolean)).size;
  $("counts").textContent = `${shown.length} rows · ${new Set(shown.map((r) => r.groupId)).size} groups · ${numbers} phone numbers`;
  $("list").replaceChildren(...shown.slice(0, 200).map((r) => {
    const li = document.createElement("li");
    const meta = document.createElement("span");
    meta.textContent = [r.phone || "number hidden", r.role, r.status, isoDate(r.date),
      counts.get(r.key) > 1 ? `in ${counts.get(r.key)} groups` : ""].filter(Boolean).join(" · ");
    li.append(displayName(r), meta);
    return li;
  }));
}

function renderChanges() {
  $("changes").hidden = !lastScan;
  const latest = log.filter((r) => r.noticed === lastScan);
  const joined = latest.filter((r) => r.change === "joined").length;
  $("changes").querySelector("summary").textContent =
    `Since previous scan: ${joined} joined, ${latest.length - joined} left or removed`;
  $("changes").querySelector("ul").replaceChildren(...latest.slice(0, 200).map((r) =>
    Object.assign(document.createElement("li"), { textContent: `${r.change}: ${r.name} (${r.group})` })));
  $("changes-csv").hidden = !log.length;
}

function render() {
  renderChanges();
  $("results").hidden = !rows.length;
  const groups = new Map(rows.map((r) => [r.groupId, `${r.year} ${r.group}`]));
  const selected = $("f-group").value;
  $("f-group").replaceChildren(new Option(`All ${groups.size} groups`, ""),
    ...[...groups].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => new Option(name, id)));
  $("f-group").value = groups.has(selected) ? selected : "";
  renderList();
}

async function busy(button, job) {
  button.disabled = true;
  try { await job(); } catch (e) { status(e.message); } finally { button.disabled = false; }
}

$("scan").onclick = () => busy($("scan"), async () => {
  status("Reading WhatsApp's local data. Keep this window open…");
  const scan = await runInWhatsApp(scanWhatsApp);
  if (scan.error) throw new Error(scan.error);
  lastScan = Date.now();
  log = [...diffRows(rows, scan).map((r) => ({ ...r, noticed: lastScan })), ...log].slice(0, 5000);
  rows = mergeRows(rows, scan);
  await api.storage.local.set({ rows, log, lastScan });
  render();
  status(`Done: ${scan.groups.length} groups scanned.` + (scan.knowsMe ? "" : " Your own number was not detected, so you may be in the list."));
  const missing = scan.groups.filter((g) => !g.cached);
  $("missing").hidden = !missing.length;
  $("missing").querySelector("summary").textContent =
    `${missing.length} groups have no full member list yet. Open each one's Group info once, then scan again.`;
  $("missing").querySelector("ul").replaceChildren(...missing.map((g) => Object.assign(document.createElement("li"), { textContent: g.name })));
});

$("diag").onclick = () => busy($("diag"), async () => {
  const report = JSON.stringify(await runInWhatsApp(diagnoseWhatsApp), null, 2);
  await navigator.clipboard.writeText(report);
  status("Diagnostics copied (field names and counts only, no contacts).");
});

function download(content, name, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  document.body.append(a); // Firefox needs the link in the page
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function exportAs(make, name, type, needsPhone) {
  const shown = filtered();
  if (!shown.length || (needsPhone && !shown.some((r) => r.phone))) {
    return status(needsPhone ? "Nothing to export: none of these rows has a phone number." : "Nothing to export.");
  }
  download(make(shown), name, type);
}
$("changes-csv").onclick = () => download(toChangesCsv(log), "wa-group-changes.csv", "text/csv");
$("csv").onclick = () => exportAs((shown) => toCsv(shown, groupCounts(rows)), "wa-groups.csv", "text/csv");
$("google").onclick = () => exportAs(toGoogleCsv, "wa-google-contacts.csv", "text/csv", true);
$("vcf").onclick = () => exportAs(toVcf, "wa-contacts.vcf", "text/vcard", true);

// Two clicks instead of confirm(): dialogs close the popup in Firefox
let armed;
$("clear").onclick = async () => {
  if (!armed) {
    $("clear").textContent = "Click again to delete";
    armed = setTimeout(() => { armed = null; $("clear").textContent = "Clear saved list"; }, 3000);
    return;
  }
  clearTimeout(armed);
  armed = null;
  $("clear").textContent = "Clear saved list";
  rows = [];
  log = [];
  lastScan = 0;
  await api.storage.local.remove(["rows", "log", "lastScan"]);
  render();
  status("Saved list cleared.");
};

for (const id of ["search", "f-group", "f-status", "f-saved", "f-multi"]) $(id).oninput = renderList;

api.storage.local.get(["rows", "log", "lastScan"]).then((s) => {
  rows = s.rows || [];
  log = s.log || [];
  lastScan = s.lastScan || 0;
  render();
});
