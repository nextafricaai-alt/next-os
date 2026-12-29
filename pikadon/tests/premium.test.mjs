import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './world.mjs';

let w, a, b, svc;
const bad = (p, re) => assert.rejects(p, re);
before(async () => {
  w = await world();
  await w.user('mum'); await w.user('dad'); await w.user('other');
  a = await w.child('Ada', {}, { email: 'mum@x.test', app_access: true, sees_fees: true });
  b = await w.child('Bo', {}, { email: 'other@x.test', app_access: true, sees_fees: true });
  a.dad = await w.insert('mgr', 'child_contacts', { child_id: a.id, full_name: 'Dad Ada', relationship: 'Father', phone: '07', email: 'dad@x.test', is_guardian: true, app_access: true });
  await w.insert('mgr', 'child_contacts', { child_id: a.id, full_name: 'Bad  Person', relationship: 'Uncle', phone: '07', collection: 'blocked' });
  svc = await w.insert('mgr', 'services', { centre_id: w.A, name: 'Evening care', kind: 'care', description: 'Until 20:00', price: 20000, unit: 'evening', places: 1, notice_days: 1 });
});
const order = (who, child, day, id = svc.id) => w.rpc(who, 'parent_order', { p_child: child.id, p_service: id, p_day: day });
const mine = async (child) => (await w.select('mgr', 'service_bookings', [['child_id', 'eq', child.id]])).pop();

test('ordering: who, when, places, once', async () => {
  await bad(w.insert('s1', 'services', { centre_id: w.A, name: 'x', kind: 'care', description: 'x', price: 1, unit: 'x' }), /row-level security/);
  await bad(order('dad', a, w.plus(2)), /receives the invoices/);
  assert.equal((await w.rpc('dad', 'parent_services', { p_child: a.id })).services[0].price, null, 'no prices without fee access');
  await bad(order('mum', b, w.plus(2)), /do not have access/);
  await bad(order('mum', a, w.day), /needs notice/); await bad(order('mum', a, w.plus(200)), /three months/);
  await order('mum', a, w.plus(2));
  await bad(order('mum', a, w.plus(2)), /already ordered/); await bad(order('other', b, w.plus(2)), /full/);
  assert.equal((await w.rpc('mum', 'parent_services', { p_child: a.id })).bookings.length, 1);
  assert.deepEqual(await w.select('mgrB', 'service_bookings'), []);
});

test('confirming charges the family once, cancelling removes it', async () => {
  const o = await mine(a), charges = async () => (await w.select('mgr', 'charges', [['child_id', 'eq', a.id]])).filter((c) => c.kind === 'extra');
  await bad(w.rpc('s1', 'decide_booking', { p_id: o.id, p_approve: true }), /Only a manager/); await bad(w.rpc('mgrB', 'decide_booking', { p_id: o.id, p_approve: true }), /Only a manager/);
  await bad(w.rpc('mgr', 'decide_booking', { p_id: o.id, p_approve: false }), /Tell the parent/);
  await w.update('mgr', 'services', svc.id, { price: 99999 });
  await w.rpc('mgr', 'decide_booking', { p_id: o.id, p_approve: true });
  assert.deepEqual((await charges()).map((c) => [c.amount, c.day]), [[20000, w.plus(2)]], 'the price agreed when ordered');
  await bad(w.rpc('mgr', 'decide_booking', { p_id: o.id, p_approve: true }), /already answered/);
  await bad(w.rpc('other', 'parent_cancel_order', { p_id: o.id }), /do not have access/);
  await w.rpc('mum', 'parent_cancel_order', { p_id: o.id });
  assert.deepEqual(await charges(), []);
  await order('other', b, w.plus(2));                                    // the place is free again
  const o2 = await mine(b); await w.rpc('mgr', 'decide_booking', { p_id: o2.id, p_approve: true });
  const inv = (await w.one(`insert into invoices(number,centre_id,family_id,bill_to,issued_on,due_on,period_from,period_to,lines,total,issued_by) select 'T1',$1,family_id,'x',$2,$2,$2,$2,'[]',1,$3 from children where id=$4 returning id`, [w.A, w.day, w.m.mgr, b.id])).id;
  await w.pg.query('update charges set invoice_id=$1 where child_id=$2', [inv, b.id]);
  await bad(w.rpc('other', 'parent_cancel_order', { p_id: o2.id }), /on an invoice/); await bad(w.rpc('mgr', 'cancel_booking', { p_id: o2.id, p_reason: 'x' }), /on an invoice/);
});

test('pickup pass: one person, one day, right code, five tries', async () => {
  const issue = (who, x = {}) => w.rpc(who, 'parent_issue_pass', { p_child: a.id, p_person: 'Aunt Rose', p_phone: '0700', p_day: w.day, ...x });
  await bad(issue('other'), /do not have access/); await bad(issue('mum', { p_person: 'bad person' }), /call the centre/); await bad(issue('mum', { p_day: w.plus(-1) }), /30 days/);
  await bad(issue('dad'), /call the centre/);                             // not allowed to collect, so cannot hand it on
  await w.rpc('s1', 'sign_in', { p_child: a.id, p_brought_by: 'Mum' });
  const old = await issue('mum'), code = await issue('mum');
  assert.match(code, /^\d{6}$/);
  const live = async () => (await w.select('s1', 'pickup_passes')).filter((p) => !p.cancelled_at);
  let [p] = await live(); assert.equal((await live()).length, 1, 'a new pass replaces the old');
  const go = (c, x = {}) => w.rpc('s1', 'sign_out_with_pass', { p_pass: p.id, p_code: c, p_identity_checked: true, ...x });
  await bad(go(code, { p_identity_checked: false }), /identity/); await bad(w.rpc('sB', 'sign_out_with_pass', { p_pass: p.id, p_code: code, p_identity_checked: true }), /do not have access/);
  const wrong = code === '000000' ? '000001' : '000000';
  assert.deepEqual(await go(wrong), { ok: false, left: 4 });
  if (old !== code) assert.deepEqual(await go(old), { ok: false, left: 3 });
  for (const t of [p, await w.select('mgr', 'audit_log')]) assert.ok(!JSON.stringify(t).includes(code) && !JSON.stringify(t).includes('code_hash'));
  await w.update('mgr', 'children', a.id, { custody_note: 'Court order' }); await bad(go(code), /has changed/); await w.update('mgr', 'children', a.id, { custody_note: null });
  assert.deepEqual(await go(code), { ok: true });
  const [v] = await w.select('mgr', 'attendance', [['child_id', 'eq', a.id]]);
  assert.deepEqual([v.collected_by_name, v.release_confirmed_by], ['Aunt Rose', 'Pickup pass from Mum Ada']);
  await bad(go(code), /not valid today/);
  await w.rpc('s1', 'sign_in', { p_child: a.id, p_brought_by: 'Mum' });
  const c2 = await issue('mum'); p = (await live()).find((x) => !x.used_at);
  for (let i = 4; i >= 0; i--) assert.equal((await go(c2 === '111111' ? '222222' : '111111')).left, i);
  await bad(go(c2), /Too many wrong/);
  await bad(w.pg.transaction(async (t) => { await t.exec('set local role authenticated'); await t.query('select * from private.pickup_codes'); }), /permission denied/);
});

test('headcount: everyone inside, anyone can tick, a drill is recorded', async () => {
  await w.rpc('s2', 'clock_in', { p_centre: w.A, p_room: w.room });
  const go = () => w.rpc('s1', 'start_headcount', { p_centre: w.A, p_kind: 'fire', p_drill: true });
  await bad(w.rpc('sB', 'start_headcount', { p_centre: w.A, p_kind: 'fire', p_drill: true }), /do not have access/);
  const h = await go(); assert.equal((await go()).id, h.id, 'a second press joins the same count');
  const people = await w.select('s2', 'headcount_people'); assert.deepEqual(people.map((x) => x.name).sort(), ['Ada T', 's2']);
  await w.rpc('s2', 'mark_safe', { p_person: people[0].id, p_safe: true }); await bad(w.rpc('sB', 'mark_safe', { p_person: people[1].id, p_safe: true }), /ended/);
  await bad(w.rpc('s1', 'end_headcount', { p_id: h.id }), /Not counted/);
  await w.rpc('s2', 'mark_safe', { p_person: people[1].id, p_safe: true }); await w.rpc('s1', 'end_headcount', { p_id: h.id });
  const [d] = await w.select('mgr', 'drills'); assert.deepEqual([d.kind, d.everyone_counted], ['fire', true]);
  await bad(w.rpc('s1', 'mark_safe', { p_person: people[0].id, p_safe: false }), /ended/);
  assert.deepEqual(await w.select('mum', 'headcount_people'), []);
});

test('rhythms and early signs compare a child with themselves', async () => {
  const c = await w.child('Cy', {}, { email: 'other@x.test', app_access: true });
  for (let n = 8; n >= 1; n--) {
    const day = w.plus(-n), at = (t) => `('${day} ${t}')::timestamp at time zone 'Africa/Kampala'`;
    await w.visit(c, day, '08:00', '16:00');
    await w.pg.query(`insert into daily_entries(centre_id,child_id,day,kind,at,ended_at,details,recorded_by) values ($1,$2,$3,'nap',${at('12:00')},${at(n > 2 ? '14:00' : '12:20')},'{}',$4),($1,$2,$3,'meal',${at('11:30')},null,$5,$4)`, [w.A, c.id, day, w.m.s1, JSON.stringify({ meal: 'lunch', ate: n > 2 ? 'all' : 'little' })]);
  }
  await w.rpc('s1', 'sign_in', { p_child: c.id, p_brought_by: 'Mum', p_mood: 'upset' });
  const signs = await w.rpc('s1', 'early_signs', { p_centre: w.A });
  assert.deepEqual(signs.map((s) => [s.child_id, s.sign]).sort(), [[c.id, 'Eating less'], [c.id, 'Sleeping less']]);
  await bad(w.rpc('mum', 'early_signs', { p_centre: w.A }), /do not have access/); await bad(w.rpc('mum', 'parent_rhythm', { p_child: c.id }), /do not have access/); await bad(w.rpc('sB', 'child_rhythm', { p_child: c.id }), /do not have access/);
  const r = await w.rpc('other', 'parent_rhythm', { p_child: c.id }); assert.equal(r.length, 9); assert.deepEqual([r[0].sleep, r[0].appetite], [120, 100]); assert.ok(!('mood' in r[0]), 'arrival mood stays with staff');
  const k = await w.rpc('other', 'parent_keepsake', { p_child: c.id }); assert.deepEqual([k.days, k.naps], [9, 8]); await bad(w.rpc('mum', 'parent_keepsake', { p_child: c.id }), /do not have access/);
});

test('nothing new is open to visitors', async () => {
  const { rows } = await w.pg.query(`select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and has_function_privilege('anon', oid, 'execute')`);
  assert.deepEqual(rows.map((r) => r.proname), ['fleet_summary']);
  await bad(w.rpc('owner', 'fleet_summary', { p_key: 'x' }), /permission denied/);
});
