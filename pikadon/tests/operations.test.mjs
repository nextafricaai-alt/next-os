import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './world.mjs';

let w, mon;
const bad = (p, re) => assert.rejects(p, re);
before(async () => {
  w = await world();
  const dow = new Date(w.day + 'T00:00Z').getUTCDay() || 7;
  mon = w.plus(15 - dow);                                  // the Monday after next
});
const shift = (n, x = {}, who = 'mgr') => w.rpc(who, 'save_shift', { p_centre: w.A, p_member: w.m.s1, p_day: w.plus(n, mon), p_starts: '08:00', p_ends: '16:00', ...x });

test('rota limits: 5 days in a row, 48 hours in 7 days, no clashes', async () => {
  await bad(shift(0, {}, 's1'), /Only a manager/);
  await bad(shift(0, { p_member: w.m.sB }), /does not work at this centre/);
  await bad(shift(0, { p_day: w.plus(-1) }), /after the day/);
  for (let i = 0; i < 5; i++) await shift(i);
  await bad(shift(5), /5 days in a row/);
  await bad(shift(1, { p_starts: '15:00', p_ends: '17:00' }), /already has a shift/);
  await shift(5, { p_on_call: true });
  await shift(0, { p_member: w.m.s2, p_starts: '06:00', p_ends: '18:00' }); await shift(1, { p_member: w.m.s2, p_starts: '06:00', p_ends: '18:00' });
  await shift(3, { p_member: w.m.s2, p_starts: '06:00', p_ends: '18:00' }); await shift(4, { p_member: w.m.s2, p_starts: '06:00', p_ends: '18:00' });
  await bad(shift(6, { p_member: w.m.s2, p_starts: '08:00', p_ends: '09:00' }), /48 hours/);
});

test('staff see shifts only once published; a change needs publishing again', async () => {
  assert.equal((await w.select('s1', 'shifts')).length, 0);
  assert.equal(await w.rpc('mgr', 'publish_rota', { p_centre: w.A, p_week: mon }), 10);
  assert.equal((await w.select('s1', 'shifts')).length, 10);
  assert.equal(await w.rpc('s1', 'confirm_shifts', { p_week: mon }), 6);
  const s = (await w.select('mgr', 'shifts', [['member_id', 'eq', w.m.s1], ['day', 'eq', mon]]))[0];
  const c = await shift(0, { p_id: s.id, p_starts: '09:00' });
  assert.equal(c.published_at, null); assert.equal(c.confirmed_at, null);
  assert.deepEqual(await w.select('sB', 'shifts'), []);
});

test('leave: flags need a reason, nobody approves their own, and shifts open up', async () => {
  await bad(w.rpc('s1', 'request_leave', { p_centre: w.A, p_kind: 'annual', p_from: mon, p_to: mon, p_member: w.m.s2 }), /own leave/);
  const l = await w.rpc('s1', 'request_leave', { p_centre: w.A, p_kind: 'annual', p_from: w.plus(1, mon), p_to: w.plus(2, mon) });
  await bad(w.rpc('s1', 'request_leave', { p_centre: w.A, p_kind: 'annual', p_from: mon, p_to: w.plus(1, mon) }), /already leave/);
  assert.ok((await w.rpc('mgr', 'leave_flags', { p_id: l.id })).some((f) => /20%/.test(f)));
  await bad(w.rpc('s2', 'decide_leave', { p_id: l.id, p_approve: true }), /Only a manager/);
  await bad(w.rpc('mgr', 'decide_leave', { p_id: l.id, p_approve: true }), /Give a reason to approve anyway/);
  await w.rpc('mgr', 'decide_leave', { p_id: l.id, p_approve: true, p_note: 'Cover arranged' });
  assert.equal((await w.select('mgr', 'shifts', [['member_id', 'eq', w.m.s1]])).length, 4);
  await bad(shift(1), /on leave/);
  const own = await w.rpc('mgr', 'request_leave', { p_centre: w.A, p_kind: 'annual', p_from: mon, p_to: mon });
  await bad(w.rpc('mgr', 'decide_leave', { p_id: own.id, p_approve: true, p_note: 'x' }), /Someone else/);
  assert.equal((await w.select('s2', 'leave_requests')).length, 0);
  await w.rpc('s1', 'cancel_leave', { p_id: l.id });
});

test('copying a week skips people who cannot work it', async () => {
  const r = await w.rpc('mgr', 'copy_week', { p_centre: w.A, p_from: mon, p_to: w.plus(7, mon) });
  assert.equal(r.copied + r.skipped.length, 8);
  await bad(w.rpc('mgr', 'copy_week', { p_centre: w.A, p_from: mon, p_to: w.plus(7, mon) }), /already has shifts/);
});

test('clocking, corrections and the weekly lock', async () => {
  await w.rpc('s1', 'clock_in', { p_centre: w.A, p_room: w.room });
  await bad(w.rpc('s1', 'clock_in', { p_centre: w.A }), /already clocked in/);
  await bad(w.rpc('sB', 'clock_in', { p_centre: w.A }), /do not work/);
  assert.equal((await w.rpc('s2', 'staff_now', { p_centre: w.A })).length, 1);
  assert.equal((await w.rpc('sB', 'staff_now', { p_centre: w.A })).length, 0);
  assert.equal((await w.select('s2', 'time_entries')).length, 0);
  await w.rpc('s1', 'clock_out'); await bad(w.rpc('s1', 'clock_out'), /not clocked in/);
  const last = w.plus(-14, mon) <= w.day ? w.plus(-21, mon) : w.plus(-28, mon);   // a finished week
  const fix = (who, p_member, x = {}) => w.rpc(who, 'correct_time', { p_centre: w.A, p_member, p_in: `${last}T08:00+03`, p_out: `${last}T17:00+03`, p_reason: 'Forgot', ...x });
  await fix('mgr', w.m.s1);
  await bad(fix('mgr', w.m.s1), /overlap/); await bad(fix('mgr', w.m.mgr), /Someone else/); await bad(fix('s2', w.m.s2), /Only a manager/);
  const [row] = (await w.rpc('mgr', 'payroll_inputs', { p_centre: w.A, p_from: last, p_to: w.plus(6, last) })).filter((r) => r.member_id === w.m.s1);
  assert.equal(row.worked, 9);
  await bad(w.rpc('mgr', 'lock_week', { p_centre: w.A, p_week: mon }), /Sunday/);
  await w.rpc('mgr', 'lock_week', { p_centre: w.A, p_week: last });
  await bad(fix('mgr', w.m.s2), /locked/); await bad(w.rpc('mgr', 'unlock_week', { p_centre: w.A, p_week: last }), /Only an owner/);
  await w.rpc('owner', 'unlock_week', { p_centre: w.A, p_week: last }); await fix('mgr', w.m.s2);
  await bad(w.rpc('s1', 'payroll_inputs', { p_centre: w.A, p_from: last, p_to: last }), /Only a manager/);
});

test('stock never goes below zero and every move is kept', async () => {
  await bad(w.insert('s1', 'stock_items', { centre_id: w.A, name: 'Wipes' }), /row-level security/);
  const i = await w.insert('mgr', 'stock_items', { centre_id: w.A, name: 'Wipes', unit: 'packs', minimum: 5 });
  await bad(w.update('mgr', 'stock_items', i.id, { quantity: 99 }), /permission denied/);
  await w.rpc('s1', 'move_stock', { p_item: i.id, p_kind: 'in', p_quantity: 10 });
  assert.equal((await w.rpc('s1', 'move_stock', { p_item: i.id, p_kind: 'out', p_quantity: 7 })).quantity, 3);
  await bad(w.rpc('s1', 'move_stock', { p_item: i.id, p_kind: 'out', p_quantity: 4 }), /Only 3 left/);
  await bad(w.rpc('sB', 'move_stock', { p_item: i.id, p_kind: 'in', p_quantity: 1 }), /not found/);
  assert.equal((await w.select('s1', 'stock_moves')).length, 2);
});

test('spending: an owner approves first, a receipt comes last', async () => {
  await bad(w.rpc('s1', 'request_expense', { p_centre: w.A, p_category: 'food', p_description: 'Milk', p_estimate: 50000 }), /Only a manager/);
  const e = await w.rpc('mgr', 'request_expense', { p_centre: w.A, p_category: 'food', p_description: 'Milk', p_estimate: 50000 });
  const pay = (who, p_amount, p_receipt = 'R1') => w.rpc(who, 'pay_expense', { p_id: e.id, p_amount, p_paid_on: w.day, p_receipt });
  await bad(pay('mgr', 40000), /approve this first/); await bad(w.rpc('mgr', 'decide_expense', { p_id: e.id, p_approve: true }), /Only an owner/);
  await bad(w.rpc('owner2', 'decide_expense', { p_id: e.id, p_approve: true }), /Only an owner/);
  await w.rpc('owner', 'decide_expense', { p_id: e.id, p_approve: true });
  await bad(pay('mgr', 60000), /more than was approved/); await bad(pay('mgr', 40000, ' '), /receipt/);
  assert.equal((await pay('mgr', 40000)).status, 'paid');
  assert.deepEqual(await w.select('s1', 'expenses'), []);
});

test('cleaning is signed by name, only as often as planned', async () => {
  await w.rpc('mgr', 'add_standard_tasks', { p_centre: w.A }); await w.rpc('mgr', 'add_standard_tasks', { p_centre: w.A });
  const tasks = await w.select('s1', 'cleaning_tasks'); assert.equal(tasks.length, 13);
  const t = tasks.find((x) => x.times === 2);
  await w.rpc('s1', 'sign_task', { p_task: t.id }); await w.rpc('s2', 'sign_task', { p_task: t.id });
  await bad(w.rpc('s1', 'sign_task', { p_task: t.id }), /already signed/); await bad(w.rpc('sB', 'sign_task', { p_task: t.id }), /not found/);
});

test('kitchen, menu, repairs and drills', async () => {
  const chk = (x) => w.rpc('s1', 'record_kitchen_check', { p_centre: w.A, p_kind: 'fridge', p_ok: true, p_reading: '4', ...x });
  await chk(); await bad(chk({ p_reading: '' }), /temperature/); await bad(chk({ p_ok: false }), /what was wrong/);
  await bad(w.rpc('s1', 'set_menu', { p_centre: w.A, p_week: 1, p_weekday: 1, p_meal: 'lunch', p_dish: 'Rice' }), /Only a manager/);
  for (const p_dish of ['Rice', 'Beans']) await w.rpc('mgr', 'set_menu', { p_centre: w.A, p_week: 1, p_weekday: 1, p_meal: 'lunch', p_dish });
  assert.deepEqual((await w.select('s1', 'menu_items')).map((m) => m.dish), ['Beans']);
  await bad(w.rpc('s1', 'report_repair', { p_centre: w.A, p_issue: 'Gate', p_location: 'Yard', p_made_safe: '' }), /kept children away/);
  const r = await w.rpc('s1', 'report_repair', { p_centre: w.A, p_issue: 'Gate', p_location: 'Yard', p_made_safe: 'Locked' });
  await bad(w.rpc('s1', 'close_repair', { p_id: r.id, p_note: 'x' }), /Only a manager/); await w.rpc('mgr', 'close_repair', { p_id: r.id, p_note: 'New hinge' });
  await bad(w.rpc('mgr', 'record_drill', { p_centre: w.A, p_kind: 'fire', p_day: w.day, p_minutes: 3, p_everyone: false }), /not counted/);
  await w.rpc('mgr', 'record_drill', { p_centre: w.A, p_kind: 'fire', p_day: w.day, p_minutes: 3, p_everyone: true });
});
