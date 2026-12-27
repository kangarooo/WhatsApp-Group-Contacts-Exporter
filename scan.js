// Both functions are injected into the web.whatsapp.com page with scripting.executeScript,
// so each one must stay self-contained (no references to anything outside its own body).
// They only READ WhatsApp Web's local database. The schema is internal to WhatsApp:
// if it changes, this is the file to edit (use "Diagnostics" in the popup to see field names).

async function scanWhatsApp() {
  const DB = "model-storage";
  const known = indexedDB.databases ? await indexedDB.databases() : null;
  if (known && !known.some((d) => d.name === DB)) {
    return { error: "WhatsApp database not found. Log in to WhatsApp Web, wait until chats load, then scan again." };
  }
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(DB); // no version: never upgrade WhatsApp's database
    req.onupgradeneeded = () => req.transaction.abort();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const each = (store, fn) => new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(store)) return resolve(false);
    const req = db.transaction(store, "readonly").objectStore(store).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return resolve(true);
      try { fn(cur.value); } catch (e) { /* one odd record must not stop the scan */ }
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });

  // WhatsApp ids appear as "123@c.us", {_serialized}, {user, server} or {id: ...}
  const wid = (x) => {
    if (!x) return "";
    if (typeof x === "string") return x.replace(/:\d+@/, "@").replace("@s.whatsapp.net", "@c.us");
    if (x._serialized) return wid(x._serialized);
    if (x.user && x.server) return wid(x.user + "@" + x.server);
    return wid(x.id);
  };
  const isGroup = (id) => id.endsWith("@g.us");
  const list = (v) => (Array.isArray(v) ? v : []);
  const ms = (t) => (typeof t === "number" && t > 0 ? (t < 1e12 ? t * 1000 : t) : 0);
  const text = (...v) => (v.find((s) => typeof s === "string" && s.trim()) || "").trim();

  const contacts = new Map();
  const lidToPn = new Map();
  await each("contact", (c) => {
    const id = wid(c.id);
    if (!id) return;
    contacts.set(id, c);
    if (id.endsWith("@lid") && c.phoneNumber) lidToPn.set(id, wid(c.phoneNumber));
    if (id.endsWith("@c.us") && c.lid) lidToPn.set(wid(c.lid), id);
  });

  const groups = new Map();
  const group = (id) => {
    if (!groups.has(id)) {
      groups.set(id, { id, name: "", created: 0, firstMsg: 0, cached: false,
        current: new Map(), past: new Map(), seen: new Map(), events: new Map() });
    }
    return groups.get(id);
  };

  await each("group-metadata", (g) => {
    const id = wid(g.id);
    if (!isGroup(id)) return;
    const t = group(id);
    t.name = text(g.subject, g.name) || t.name;
    t.created = ms(g.creation) || t.created;
  });
  await each("chat", (c) => {
    const id = wid(c.id);
    if (isGroup(id)) group(id).name ||= text(c.name, c.formattedTitle);
  });

  await each("participant", (r) => {
    const id = wid(r.groupId || r.id || r.gid);
    if (!isGroup(id)) return;
    const t = group(id);
    const admins = new Set([...list(r.admins), ...list(r.superAdmins)].map(wid));
    for (const p of list(r.participants)) {
      const pid = wid(p);
      if (!pid) continue;
      t.cached = true;
      t.current.set(pid, admins.has(pid) || !!(p && (p.isAdmin || p.isSuperAdmin)));
    }
    for (const p of list(r.pastParticipants)) {
      const pid = wid(p);
      if (pid) t.past.set(pid, { status: /remov/i.test(String(p.leaveReason)) ? "removed" : "left", at: ms(p.leaveTs) });
    }
  });

  // Own ids, so you are not exported and groups you are no longer in can be recognised
  const me = new Set();
  for (const key of ["last-wid-md", "last-wid", "WALid"]) {
    try {
      const v = wid(JSON.parse(localStorage.getItem(key)));
      if (v) me.add(v);
    } catch (e) { /* key missing */ }
  }
  for (const [lid, pn] of lidToPn) if (me.has(pn) || me.has(lid)) { me.add(lid); me.add(pn); }

  // Chat history: who wrote, who was added / removed / left. Message text is never read.
  await each("message", (m) => {
    const key = typeof m.id === "string" ? m.id : String((m.id && m.id._serialized) || "");
    const gid = [wid(m.from), wid(m.to), wid(m.id && m.id.remote), key.split("_")[1] || ""].find(isGroup);
    if (!gid) return;
    const t = group(gid);
    const at = ms(m.t);
    if (at && (!t.firstMsg || at < t.firstMsg)) t.firstMsg = at;
    const author = wid(m.author || (m.id && m.id.participant) || key.split("_")[3] || "");
    if (m.type === "gp2") {
      const action = { leave: "left", remove: "removed", add: "joined", invite: "joined" }[m.subtype];
      if (!action) return;
      const who = list(m.recipients).map(wid);
      if (!who.length && action === "left" && author) who.push(author);
      for (const pid of who) {
        const old = t.events.get(pid);
        if (pid && (!old || at >= old.at)) t.events.set(pid, { status: action, at });
      }
    } else if (author && !isGroup(author)) {
      if (at >= (t.seen.get(author) || 0)) t.seen.set(author, at);
    }
  });
  db.close();

  const person = (id) => {
    const lid = id.endsWith("@lid");
    const pn = lid ? lidToPn.get(id) || "" : id;
    const recs = [contacts.get(id), contacts.get(pn)].filter(Boolean);
    const phone = pn.endsWith("@c.us") ? "+" + pn.split("@")[0].replace(/\D/g, "") : "";
    const savedName = text(...recs.map((c) => c.name));
    const saved = !!savedName || recs.some((c) => c.isAddressBookContact === 1 || c.isAddressBookContact === true || c.isMyContact === true);
    const waName = text(...recs.map((c) => c.pushname), ...recs.map((c) => c.notifyName), ...recs.map((c) => c.verifiedName));
    return { key: phone || id, name: savedName || waName || phone || "Hidden number", waName, phone, saved };
  };

  const rows = [];
  const groupList = [];
  for (const g of groups.values()) {
    const out = new Map();
    const add = (id, status, role, at) => {
      if (me.has(id)) return;
      const p = person(id);
      if (!out.has(p.key)) out.set(p.key, { ...p, wid: id, status, role, date: at || 0 });
      else if (role === "admin") out.get(p.key).role = "admin";
    };
    const stillIn = g.cached && me.size ? [...g.current.keys()].some((id) => me.has(id)) : null;
    const myEvent = [...g.events].filter(([id]) => me.has(id)).sort((a, b) => b[1].at - a[1].at)[0];
    const iAmOut = stillIn === false || (stillIn === null && !!myEvent && myEvent[1].status !== "joined");

    for (const [id, admin] of g.current) add(id, iAmOut ? "was member" : "current", admin ? "admin" : "member", 0);
    for (const [id, e] of g.past) add(id, e.status, "member", e.at);
    for (const [id, e] of g.events) if (e.status !== "joined") add(id, e.status, "member", e.at);
    // Wrote in the group (or was added) but is not in the cached member list
    for (const [id, at] of g.seen) add(id, g.cached && !iAmOut ? "past" : "seen in history", "member", at);
    for (const [id, e] of g.events) if (e.status === "joined") add(id, g.cached && !iAmOut ? "past" : "seen in history", "member", e.at);

    if (!out.size && !g.cached) {
      if (g.name) groupList.push({ id: g.id, name: g.name, cached: false });
      continue;
    }
    const name = g.name || "Group " + g.id.split("@")[0];
    const year = new Date(g.created || g.firstMsg || Date.now()).getFullYear();
    groupList.push({ id: g.id, name, cached: g.cached, iAmOut });
    for (const r of out.values()) rows.push({ groupId: g.id, group: name, year, ...r });
  }
  if (!groupList.length) return { error: "No groups found. WhatsApp may have changed its database. Run Diagnostics." };
  return { rows, groups: groupList, knowsMe: me.size > 0 };
}

// Store names, record counts and field names only. No names, numbers or message content.
async function diagnoseWhatsApp() {
  const report = { databases: (indexedDB.databases ? await indexedDB.databases() : []).map((d) => d.name), stores: {} };
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("model-storage");
    req.onupgradeneeded = () => req.transaction.abort();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const done = (r) => new Promise((resolve) => { r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(null); });
  for (const name of ["contact", "chat", "group-metadata", "participant", "message"]) {
    if (!db.objectStoreNames.contains(name)) { report.stores[name] = "missing"; continue; }
    const count = await done(db.transaction(name).objectStore(name).count());
    const sample = (await done(db.transaction(name).objectStore(name).getAll(null, 50))) || [];
    const fields = {};
    for (const rec of sample) {
      for (const [k, v] of Object.entries(rec || {})) fields[k] = Array.isArray(v) ? "array" : typeof v;
    }
    report.stores[name] = { count, fields };
  }
  db.close();
  return report;
}
