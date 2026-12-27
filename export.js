// Pure formatting helpers (no browser APIs).

const personKey = (r) => r.groupId + "|" + r.key;

// Keeps people from earlier scans, so members who disappear later are not lost.
function mergeRows(old, scan) {
  const fresh = new Map(scan.rows.map((r) => [personKey(r), r]));
  const listed = new Set(scan.groups.filter((g) => g.cached && !g.iAmOut).map((g) => g.id));
  for (const r of old) {
    if (fresh.has(personKey(r))) continue;
    const gone = r.status === "current" && listed.has(r.groupId);
    fresh.set(personKey(r), gone ? { ...r, status: "past" } : r);
  }
  return [...fresh.values()].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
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

function toCsv(rows) {
  return csv([
    ["Full Name", "Year", "Group", "Name", "WhatsApp Name", "Phone", "Saved", "Role", "Status", "Status Date"],
    ...rows.map((r) => [displayName(r), r.year, r.group, r.name, r.waName, r.phone, r.saved ? "Yes" : "No", r.role, r.status, isoDate(r.date)]),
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

if (typeof module !== "undefined") module.exports = { mergeRows, displayName, toCsv, toGoogleCsv, toVcf };
