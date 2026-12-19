/* Run apply() against the current board inside the Host root transaction.
   A phone receives table IDs and cleaning cycles only. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./core.js'), require('./reservation-quota.js'));
  } else {
    root.FZBusserFloor = factory(root.HostCore, root.ReservationQuota);
  }
})(globalThis, function (C, quota) {
  'use strict';

  const validCycle = value => typeof value === 'string' && /^[a-zA-Z0-9_:.\-]{1,130}$/.test(value);
  const validId = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
  const validTime = at => Number.isSafeInteger(at) && at > 0 && at <= 8640000000000000;
  const list = value => typeof value === 'string' ? [value] : C.list(value);

  function protectedTables(live, reservations) {
    const protectedIds = new Set();
    for (const p of list(live.parties)) {
      if (!p) continue;
      protectedIds.add(p.primary);
      for (const id of list(p.secondary)) protectedIds.add(id);
    }
    for (const r of list(reservations)) {
      if (!r || quota?.released(r)) continue;
      if (/^\d{4}-\d\d-\d\d$/.test(r.date) && r.date !== live.day) continue;
      protectedIds.add(r.table);
      for (const id of list(r.secondary)) protectedIds.add(id);
    }
    return protectedIds;
  }

  // A legacy empty-table STATUS has no history entry. A later unlogged
  // STATUS could therefore be a new cycle. Do not reuse the earlier one.
  function legacyCycle(live, id, now) {
    let latest = null;
    for (const [key, event] of Object.entries(live.tableHistory || {})) {
      if (event?.day !== live.day) continue;
      for (const change of list(event.changes)) {
        if (!list(change?.tables).includes(id)) continue;
        const {sequence, at} = event;
        if (!Number.isSafeInteger(sequence) || sequence < 1 || !validTime(at) || at > now) return null;
        if (latest && (sequence === latest.sequence || (sequence - latest.sequence) * (at - latest.at) < 0)) return null;
        if (!latest || sequence > latest.sequence) latest = {key, sequence, at, change};
      }
    }
    if (!latest || latest.change.action !== 'CLEANING' || C.dayAt(latest.at) !== live.day) return null;
    const {key, at, change} = latest;
    if (!change.from || change.to || !C.members(change.from).includes(id)) return null;
    const receipt = live.receipts?.[key];
    if (receipt?.type !== 'STATUS' || receipt.at !== at || !validCycle(key)) return null;
    for (const [other, entry] of Object.entries(live.receipts)) {
      if (entry?.type === 'STATUS' && entry.at >= at && !live.tableHistory[other]) return null;
    }
    for (const entry of list(live.busserReceipts)) {
      if (entry?.at >= at && list(entry.done).includes(id)) return null;
    }
    return key;
  }

  function snapshot(root, now = Date.now()) {
    const live = root?.live || {};
    const {day, revision} = live;
    const current = validTime(now) && day === C.dayAt(now) && Number.isSafeInteger(revision) &&
      revision >= 0 && revision < Number.MAX_SAFE_INTEGER;
    const locked = protectedTables(live, root?.reservations);
    const tables = [];
    for (const config of list(root?.config?.tables)) {
      const id = config?.id;
      if (typeof id !== 'string' || !id) continue;
      const t = live.tables?.[id];
      let cycle = null;
      // Strict shape also protects held, linked and unrecognized future table data.
      if (current && !locked.has(id) && t?.status === 'cleaning' &&
          Object.keys(t).every(k => k === 'status' || k === 'busserCycle')) {
        if (!Object.hasOwn(t, 'busserCycle')) cycle = legacyCycle(live, id, now);
        else if (validCycle(t.busserCycle)) cycle = t.busserCycle;
      }
      tables.push({id, cycle});
    }
    return {day, revision, tables};
  }

  function apply(root, op, now = Date.now()) {
    const live = root?.live;
    if (!live || !validId(op?.id) || Object.hasOwn(live.busserReceipts || {}, op.id) ||
        !validTime(now) || !validTime(op.expires) || op.expires <= now || op.day !== live.day ||
        !Array.isArray(op.items) || !op.items.length) return root;

    const cycles = new Map(snapshot(root, now).tables.map(t => [t.id, t.cycle]));
    const requested = new Map();
    for (const item of op.items) {
      if (typeof item?.id !== 'string' || !item.id) return root;
      // Reject conflicting duplicate tokens for a table, collapse identical retries.
      const {id, cycle} = item;
      requested.set(id, requested.has(id) && requested.get(id) !== cycle ? null : cycle);
    }
    const done = [], blocked = [];
    for (const [id, cycle] of requested) {
      if (validCycle(cycle) && cycles.get(id) === cycle) done.push(id);
      else blocked.push(id);
    }
    if (!done.length) return root;

    const tables = {...live.tables};
    for (const id of done) tables[id] = {status: 'ready'};
    const prior = Object.entries(live.busserReceipts || {}).sort((a, b) => b[1].at - a[1].at);
    const busserReceipts = Object.fromEntries(prior.slice(0, 79));
    busserReceipts[op.id] = {at: now, done, blocked};
    return {...root, live: {...live, tables, busserReceipts, revision: live.revision + 1, updatedAt: now}};
  }
  return {snapshot, apply};
});
