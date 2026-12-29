import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './world.mjs';

let w, kid;
const bad = (p, re) => assert.rejects(p, re);
before(async () => {
  w = await world();
  await w.user('mum');
  kid = await w.child('Zed', {}, { full_name: 'Private Parent', email: 'mum@x.test', app_access: true });
  await w.rpc('s1', 'sign_in', { p_child: kid.id, p_brought_by: 'Mum' });
});

test('figures match the records, centre by centre', async () => {
  await w.rpc('mgr', 'record_payment', { p_family: kid.family_id, p_amount: 7000, p_method: 'cash' });
  const e = await w.rpc('owner', 'request_expense', { p_centre: w.A, p_category: 'food', p_description: 'Milk', p_estimate: 3000 });
  await w.rpc('owner', 'decide_expense', { p_id: e.id, p_approve: true }); await w.rpc('owner', 'pay_expense', { p_id: e.id, p_amount: 2500, p_paid_on: w.day, p_receipt: '1' });
  const d = await w.rpc('owner', 'owner_dashboard');
  assert.deepEqual(d.map((c) => c.name), ['AAA', 'BBB']);
  const a = d[0];
  assert.deepEqual([a.enrolled, a.capacity, a.came_today, a.inside_now, a.received_month, a.spent_month, a.not_banked, a.drills_late], [1, 10, 1, 1, 7000, 2500, 7000, 3]);
  assert.equal(a.updates_rate, null, 'no past days, so no rate is made up');
  assert.deepEqual((await w.rpc('mgr', 'owner_dashboard')).map((c) => c.name), ['AAA']);
  for (const who of ['s1', 'mum']) assert.deepEqual(await w.rpc(who, 'owner_dashboard'), []);
});

test('rates count only days that are over', async () => {
  const y = w.plus(-1);
  await w.visit(kid, y, '08:00', '12:00');
  await w.pg.query(`insert into daily_updates(centre_id,child_id,day,moment,sent_by) values ($1,$2,$3,'x',$4)`, [w.A, kid.id, y, w.m.s1]);
  const t = await w.insert('mgr', 'cleaning_tasks', { centre_id: w.A, title: 'T', every: 'day', times: 2 });
  await w.pg.query(`insert into cleaning_done(centre_id,task_id,period,done_by) values ($1,$2,$3,$4)`, [w.A, t.id, y, w.m.s1]);
  const [a] = await w.rpc('owner', 'owner_dashboard');
  assert.equal(a.updates_rate, 100); assert.equal(a.cleaning_rate, 50);
});

test('licences: thresholds, renewal and access', async () => {
  const add = (title, days, x = {}) => w.insert('mgr', 'compliance_items', { centre_id: w.A, title, expires_on: w.plus(days), ...x });
  const i = await add('Fire certificate', -1); await add('Licence', 10); await add('Insurance', 40); await add('First aid', 200, { member_id: w.m.s1 });
  await bad(add('First aid', 20, { member_id: w.m.sB }), /does not work/);
  const [a] = await w.rpc('owner', 'owner_dashboard');
  assert.deepEqual([a.expired, a.expiring_15, a.expiring_60, a.documents], [1, 1, 1, 4]);
  await w.update('mgr', 'compliance_items', i.id, { renewal_filed_on: w.day });
  assert.equal((await w.update('mgr', 'compliance_items', i.id, { expires_on: w.plus(365) })).renewal_filed_on, null);
  for (const who of ['s1', 'mgrB', 'owner2', 'mum']) assert.deepEqual(await w.select(who, 'compliance_items'), []);
  await bad(w.insert('s1', 'compliance_items', { centre_id: w.A, title: 'x', expires_on: w.day }), /row-level security/);
});

test('finance report and budget', async () => {
  await bad(w.rpc('mgr', 'set_budget', { p_centre: w.A, p_month: w.day, p_amounts: { food: 1 } }), /Only an owner/);
  await w.rpc('owner', 'set_budget', { p_centre: w.A, p_month: w.day, p_amounts: { income: 9000, food: 4000, rent: '' } });
  const r = await w.rpc('mgr', 'finance_report', { p_centre: w.A, p_month: w.day });
  assert.deepEqual([r.received, r.spent, r.budget, r.months.length], [7000, { food: 2500 }, { income: 9000, food: 4000 }, 6]);
  await bad(w.rpc('mgrB', 'finance_report', { p_centre: w.A, p_month: w.day }), /Only a manager/);
});

test('NEXT OS link: totals only, one live key, stops when revoked', async () => {
  await bad(w.rpc('mgr', 'create_fleet_link'), /Only an owner/);
  const k1 = await w.rpc('owner', 'create_fleet_link'), read = (p_key) => w.rpc(null, 'fleet_summary', { p_key });
  const out = await read(k1);
  assert.equal(out.length, 2);
  for (const secret of ['Zed', 'Private Parent', 'mum@x.test', '0700000001', 's1@']) assert.ok(!JSON.stringify(out).includes(secret), secret);
  const k2 = await w.rpc('owner', 'create_fleet_link');
  await bad(read(k1), /not active/); await read(k2); await bad(read(''), /not active/); await bad(read(null), /not active/);
  await bad(w.select('owner', 'fleet_links'), /permission denied/);
  assert.ok((await w.rpc('owner', 'fleet_link_status')).last_used_at); assert.equal(await w.rpc('owner2', 'fleet_link_status'), null); assert.equal(await w.rpc('mgr', 'fleet_link_status'), null);
  await w.rpc('owner', 'revoke_fleet_link'); await bad(read(k2), /not active/);
});

test('anonymous visitors can run nothing else', async () => {
  const { rows } = await w.pg.query(`select proname from pg_proc where pronamespace = 'public'::regnamespace and has_function_privilege('anon', oid, 'execute')`);
  assert.deepEqual(rows.map((r) => r.proname), ['fleet_summary']);
  const open = await w.pg.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (not relrowsecurity or has_any_column_privilege('anon', oid, 'select,insert,update'))`);
  assert.deepEqual(open.rows, []);
});
