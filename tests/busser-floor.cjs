'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const C = require('../dist/core.js');
const F = require('../dist/busser-floor.js');
const now = Date.parse('2026-12-18T21:00:00Z');
const group = ['A1', 'D2', 'C6', 'H3'];
const config = {tables: [...group, 'Bar 1'].map(id => ({id, label: id, x: 20}))};
const cleaning = id => ({status: 'cleaning', busserCycle: 'op_91823:' + id.replace(' ', '-')});
const idFor = n => '22222222-3333-4444-8222-' + String(n).padStart(12, '0');
function board() {
  const live = C.initial(config, now - 3000);
  live.revision = 100;
  live.shifts.PM.rows.push({id: 's', server: 'Example', section: '1', entries: []});
  live.waiting = {guest: {name: 'Private name'}};
  for (const id of group) live.tables[id] = cleaning(id);
  return {config, live, reservations: {}, historyDays: {example: {}}, tv: {enabled: true}};
}
function request(root, ids = group, at = now) {
  const snapshot = F.snapshot(root, at);
  return {id: idFor(1), expires: at + 10000, day: snapshot.day,
    items: ids.map(id => snapshot.tables.find(t => t.id === id))};
}
function legacy() {
  const root = board();
  const run = (type, id, at, fields) => {
    root.live = C.reduce(root.live, {type, id, at, day: root.live.day, shift: 'PM', ...fields}, config, at);
  };
  for (const id of group) root.live.tables[id] = {status: 'ready'};
  run('SEAT', 'seating', now - 2000, {table: 'A1', rowId: 's', people: 4, secondary: ['D2']});
  run('STATUS', 'cleanup', now - 1000, {table: 'D2', status: 'cleaning'});
  for (const id of ['A1', 'D2']) delete root.live.tables[id].busserCycle;
  return root;
}

test('browser export sends only config table IDs, cycles, business day and revision', () => {
  const context = vm.createContext({});
  for (const file of ['core', 'reservation-quota', 'busser-floor']) {
    vm.runInContext(readFileSync(require.resolve('../dist/' + file + '.js'), 'utf8'), context);
  }
  const root = board();
  root.live.tables.extra = cleaning('extra');
  root.live.parties.guest = {primary: 'Bar 1', people: 4, id: 'sensitive'};
  const expected = {day: root.live.day, revision: root.live.revision, tables: [
    ...group.map(id => ({id, cycle: cleaning(id).busserCycle})), {id: 'Bar 1', cycle: null}
  ]};
  assert.deepEqual(JSON.parse(JSON.stringify(context.FZBusserFloor.snapshot(root, now))), expected);
  assert.deepEqual(F.snapshot(root, now), expected);
});

test('four tables become ready in one immutable commit, all unrelated fields are preserved', () => {
  const root = board(), before = structuredClone(root), op = request(root);
  const after = F.apply(root, op, now);
  assert.notEqual(after, root);
  assert.deepEqual(root, before);
  const expected = structuredClone(before);
  for (const id of group) expected.live.tables[id] = {status: 'ready'};
  expected.live.revision++;
  expected.live.updatedAt = now;
  expected.live.busserReceipts = {[op.id]: {at: now, done: group, blocked: []}};
  assert.deepEqual(after, expected);
  for (const key of ['receipts', 'waiting', 'tableHistory', 'parties', 'shifts']) assert.equal(after.live[key], root.live[key]);
  for (const key of ['config', 'tv', 'reservations', 'historyDays']) assert.equal(after[key], root[key]);
  assert.equal(F.apply(after, op, now + 1), after);
  assert.equal(F.apply(after, {...op, id: idFor(2)}, now + 1), after);
});

test('transaction retry checks changed floor, linked reservations and cleaning identity for each table', () => {
  const root = board(), op = request(root);
  root.live.tables.D2 = {status: 'seated', partyId: 'x'};
  root.live.tables.C6.busserCycle = 'another-cycle';
  root.live.revision++;
  root.reservations.r = {date: root.live.day, table: 'Bar 1', secondary: {0: 'H3'}, status: 'scheduled'};
  const after = F.apply(root, op, now);
  assert.deepEqual(after.live.busserReceipts[op.id], {at: now, done: ['A1'], blocked: ['D2', 'C6', 'H3']});
  for (const id of ['D2', 'C6', 'H3']) assert.equal(after.live.tables[id], root.live.tables[id]);
  assert.equal(after.live.revision, 102);
  delete after.reservations.r;
  assert.equal(F.apply(after, op, now + 1), after, 'replaying partial result never releases blocked table');
});

test('active primary and secondary reservations and parties protect even inconsistent floor data', () => {
  const root = board(), op = request(root);
  root.live.parties.x = {primary: 'A1', secondary: {0: 'D2'}};
  root.reservations.r = {date: root.live.day, table: 'C6', secondary: ['H3'], status: 'seated'};
  assert(F.snapshot(root, now).tables.every(t => t.cycle === null));
  assert.equal(F.apply(root, op, now), root);
  assert.equal(root.live.busserReceipts, undefined);
  for (const status of ['scheduled', 'seated', 'confirmed', 'unknown']) {
    root.reservations.r.status = status;
    assert.equal(F.apply(root, op, now), root);
  }
  for (const status of ['deleted', 'canceled', 'cancelled', 'done', 'completed', 'no-show']) {
    root.reservations.r.status = status;
    assert.deepEqual(F.apply(root, op, now).live.busserReceipts[op.id].done, ['C6', 'H3']);
  }
  root.reservations.r.status = 'scheduled';
  root.reservations.r.date = '2026-12-19';
  assert.deepEqual(F.apply(root, op, now).live.busserReceipts[op.id].done, ['C6', 'H3']);
});

test('ready, reserved, missing, stale, held, linked and unknown statuses fail closed', () => {
  const root = board(), op = request(root, ['A1']);
  for (const patch of [
    {status: 'ready'}, {status: 'reserved'}, {status: 'offline'}, {status: 'seated'},
    {holdShift: 'PM'}, {heldAt: now}, {partyId: 'p'}, {reservationId: 'r'},
    {busserCycle: null}, {busserCycle: ''}, {busserCycle: 'x'.repeat(131)}, {busserCycle: 'wrong/token'},
    {busserCycle: 100}, {busserCycle: 'newCycle'}
  ]) {
    root.live.tables.A1 = {...cleaning('A1'), ...patch};
    assert.equal(F.apply(root, op, now), root);
  }
  delete root.live.tables.A1;
  assert.equal(F.apply(root, op, now), root);
  root.live.tables.A1 = cleaning('A1');
  root.config = {tables: config.tables.slice(1)};
  assert.equal(F.apply(root, op, now), root);
});

test('expiry, invalid requests, invalid tokens and missing state never create writes', () => {
  const root = board(), op = request(root, ['A1']);
  const broken = [
    {id: '__proto__'}, {id: 'bad/uuid'}, {id: 42}, {day: '2026-12-17'},
    {expires: now}, {expires: now - 1}, {expires: Infinity}, {expires: String(now + 1)},
    {items: null}, {items: []}, {items: [null]}, {items: [{id: 'A1', cycle: null}]},
    {items: [{id: 'Bar 1', cycle: null}]}, {items: [{id: '__proto__', cycle: 'abc'}]},
    {items: [op.items[0], {id: 'A1', cycle: 'conflict'}]}
  ];
  for (const fields of broken) assert.equal(F.apply(root, {...op, ...fields}, now), root);
  assert.equal(F.apply(root, null, now), root);
  assert.equal(F.apply(null, op, now), null);
  assert.equal(F.apply(root, op, NaN), root);
  const twice = F.apply(root, {...op, items: [...op.items, ...op.items]}, now);
  assert.deepEqual(twice.live.busserReceipts[op.id].done, ['A1']);
});

test('Chicago 4 AM rollover invalidates an unexpired order in winter and summer', () => {
  for (const cutoff of ['2026-12-19T10:00:00Z', '2026-06-19T09:00:00Z']) {
    const t = Date.parse(cutoff), root = board();
    root.live.day = C.dayAt(t - 1);
    root.live.updatedAt = t - 1000;
    const op = request(root, group, t - 1);
    assert.notEqual(F.apply(root, op, t - 1), root);
    assert.equal(F.apply(root, op, t), root);
    assert(F.snapshot(root, t).tables.every(t => t.cycle === null));
    root.live.day = C.dayAt(t);
    assert.equal(F.apply(root, op, t), root);
  }
});

test('legacy joined cleaning from actual Host reducer, including sparse Firebase objects', () => {
  const root = legacy();
  const event = root.live.tableHistory.cleanup;
  event.changes = {0: {...event.changes[0], tables: {0: 'A1', 1: 'D2'}}};
  delete event.changes[0].to;
  const op = request(root, ['A1', 'D2']);
  assert.deepEqual(op.items, [{id: 'A1', cycle: 'cleanup'}, {id: 'D2', cycle: 'cleanup'}]);
  const after = F.apply(root, op, now);
  assert.deepEqual(after.live.busserReceipts[op.id].done, ['A1', 'D2']);
  after.live.tables.A1 = {status: 'cleaning'};
  assert.equal(F.apply(after, {...op, id: idFor(2)}, now + 1), after);
});

test('ambiguous, replaced, old or stale legacy history cannot reactivate an earlier cleaning task', () => {
  const source = legacy(), op = request(source, ['A1']);
  for (const mutate of [
    live => {delete live.tableHistory;},
    live => {delete live.receipts.cleanup;},
    live => {live.tableHistory.cleanup.day = '2026-12-17';},
    live => {live.tableHistory.cleanup.changes[0].action = 'RESTORED';},
    live => {live.receipts.later = {at: now, type: 'STATUS'};},
    live => {live.tableHistory.newer = {day: live.day, sequence: 3, at: now, changes: [{tables: ['A1'], action: 'SEATED'}]};},
    live => {live.tableHistory.conflict = structuredClone(live.tableHistory.cleanup);},
    live => {live.tables.A1.busserCycle = 'other-cleaning';}
  ]) {
    const root = structuredClone(source);
    mutate(root.live);
    assert.equal(F.apply(root, op, now), root);
  }
});

test('dedicated receipt history retains only the latest 80 without touching Host receipts', () => {
  const root = board();
  root.live.receipts.host = {at: now, type: 'STATUS'};
  root.live.busserReceipts = Object.fromEntries(Array.from({length: 80}, (_, n) =>
    [idFor(n + 2), {at: now - n - 1, done: ['H3'], blocked: []}]));
  const op = request(root, ['A1']);
  const after = F.apply(root, op, now), receipts = after.live.busserReceipts;
  assert.equal(Object.keys(receipts).length, 80);
  assert(receipts[op.id] && receipts[idFor(2)]);
  assert.equal(receipts[idFor(81)], undefined);
  assert(root.live.busserReceipts[idFor(81)]);
  assert.equal(after.live.receipts, root.live.receipts);
});
