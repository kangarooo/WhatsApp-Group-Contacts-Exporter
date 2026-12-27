// Pure formatting helpers (no browser APIs).

const personKey = (r) => r.groupId + "|" + r.key;

// Keeps people from earlier scans, so members who disappear later are not lost.
function mergeRows(old, scan) {
  const fresh = new Map(scan.rows.map((r) => [personKey(r), r]));
  const wids = new Set(scan.rows.map((r) => r.groupId + "|" + r.wid));
  const listed = new Set(scan.groups.filter((g) => g.cached && !g.iAmOut).map((g) => g.id));
  for (const r of old) {
    if (fresh.has(personKey(r)) || (r.wid && wids.has(r.groupId + "|" + r.wid))) continue;
    const gone = r.status === "current" && listed.has(r.groupId);
    fresh.set(personKey(r), gone ? { ...r, status: "past" } : r);
  }
  return [...fresh.values()].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}

// Who joined or left since the previous scan. A group is compared only if both scans have its
// member list, so a first scan (or a list that failed to load) is not reported as changes.
function diffRows(old, scan) {
  const listed = new Set(scan.groups.filter((g) => g.cached && !g.iAmOut).map((g) => g.id));
  const current = (rows) => rows.filter((r) => r.status === "current" && listed.has(r.groupId));
  const before = current(old), now = current(scan.rows);
  const compared = new Set(before.map((r) => r.groupId));
  const ids = (r) => [personKey(r), r.groupId + "|" + (r.wid || r.key)];
  const missingFrom = (rows) => {
    const have = new Set(rows.flatMap(ids));
    return (r) => compared.has(r.groupId) && !ids(r).some((id) => have.has(id));
  };
  const latest = new Map(scan.rows.map((r) => [personKey(r), r]));
  return [
    ...now.filter(missingFrom(before)).map((r) => ({ ...r, change: "joined" })),
    ...before.filter(missingFrom(now)).map((r) => {
      const status = latest.get(personKey(r))?.status;
      return { ...r, change: status === "removed" ? "removed" : "left" };
    }),
  ];
}

// person -> number of different groups they appear in
function groupCounts(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.key)) groups.set(r.key, new Set());
    groups.get(r.key).add(r.groupId);
  }
  return new Map([...groups].map(([key, set]) => [key, set.size]));
}

function toChangesCsv(log) {
  return csv([
    ["Noticed On", "Change", "Full Name", "Group", "Name", "Phone"],
    ...log.map((r) => [isoDate(r.noticed), r.change, displayName(r), r.group, r.name, r.phone]),
  ]);
}

// "2024 Group name - ★ Person" (★ = saved in your contacts)
const displayName = (r) => `${r.year} ${r.group} - ${r.saved ? "★ " : ""}${r.name}`;
const isoDate = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "");

function csv(table) {
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s) && !/^\+\d+$/.test(s)) s = "'" + s; // stop spreadsheet formulas
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // The BOM makes Excel read Latvian letters and ★ correctly
  return "\uFEFF" + table.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

function toCsv(rows, counts = groupCounts(rows)) {
  return csv([
    ["Full Name", "Year", "Group", "Name", "WhatsApp Name", "Phone", "Saved", "Role", "Status", "Status Date", "Groups"],
    ...rows.map((r) => [displayName(r), r.year, r.group, r.name, r.waName, r.phone, r.saved ? "Yes" : "No", r.role, r.status, isoDate(r.date), counts.get(r.key)]),
  ]);
}

// One contact per phone number, so people in several groups are not imported several times.
// Google Contacts builds the shown name from First/Last Name, so the whole name goes in First Name.
function byPerson(rows) {
  const people = new Map();
  for (const r of rows) {
    if (!r.phone) continue;
    if (!people.has(r.phone)) people.set(r.phone, []);
    people.get(r.phone).push(r);
  }
  return [...people.values()];
}

const describe = (all) => all.map((r) => `${r.year} ${r.group} (${r.role}, ${r.status}${r.date ? " " + isoDate(r.date) : ""})`).join("; ");

function toGoogleCsv(rows) {
  const label = (s) => s.replace(/:::/g, ":").trim();
  return csv([
    ["First Name", "Last Name", "Notes", "Labels", "Phone 1 - Label", "Phone 1 - Value"],
    ...byPerson(rows).map((all) => [
      displayName(all[0]), "", "WhatsApp groups: " + describe(all),
      ["* myContacts", ...new Set(all.map((r) => label(`WA ${r.year} ${r.group}`)))].join(" ::: "),
      "Mobile", all[0].phone,
    ]),
  ]);
}

function toVcf(rows) {
  const esc = (s) => String(s).replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
  return byPerson(rows).map((all) => [
    "BEGIN:VCARD", "VERSION:3.0",
    "FN:" + esc(displayName(all[0])),
    "N:;" + esc(displayName(all[0])) + ";;;",
    "TEL;TYPE=CELL:" + all[0].phone,
    "NOTE:" + esc("WhatsApp groups: " + describe(all)),
    "END:VCARD",
  ].join("\r\n")).join("\r\n") + "\r\n";
}

if (typeof module !== "undefined") module.exports = { mergeRows, diffRows, groupCounts, toChangesCsv, displayName, toCsv, toGoogleCsv, toVcf };
