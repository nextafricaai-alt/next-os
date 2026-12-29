import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './world.mjs';

let w, a, b, sk;
const bad = (p, re) => assert.rejects(p, re);
before(async () => {
  w = await world();
  await w.user('mum'); await w.user('dad'); await w.user('other');
  const born = w.plus(-800);                                             // about 26 months
  a = await w.child('Ada', { date_of_birth: born, immunisation_seen: true }, { email: 'mum@x.test', app_access: true, sees_fees: true });
  a.dad = await w.insert('mgr', 'child_contacts', { child_id: a.id, full_name: 'Dad Ada', relationship: 'Father', phone: '07', email: 'dad@x.test', is_guardian: true, app_access: true });
  b = await w.child('Bo', { date_of_birth: born, immunisation_seen: true }, { email: 'other@x.test', app_access: true, sees_fees: true, phone: '0711' });
  await bad(w.rpc('s1', 'add_standard_skills', { p_centre: w.A }), /Only a manager/);
  await w.rpc('mgr', 'add_standard_skills', { p_centre: w.A });
  sk = (await w.rpc('s1', 'child_progress', { p_child: a.id })).skills;
});
const mine = async (who) => w.rpc(who, 'parent_reminders_now');
const invoice = async (child, due, total, n) => (await w.one(`insert into invoices(number,centre_id,family_id,bill_to,issued_on,due_on,period_from,period_to,lines,total,issued_by)
  select $5,$1,family_id,'x',$2::date - 7,$2,$2,$2,'[]',$6,$3 from children where id=$4 returning id`, [w.A, due, w.m.mgr, child.id, n, total])).id;

test('a check covers the skills for the age and keeps only changes', async () => {
  assert.equal(sk.length, 15); assert.ok(sk.some((s) => s.name === 'Joins two or more words') && !sk.some((s) => s.name === 'Rolls over'));
  const go = (who, marks) => w.rpc(who, 'record_check', { p_child: a.id, p_marks: marks });
  assert.equal(await go('s1', { [sk[0].id]: 'achieved', [sk[1].id]: 'not_yet' }), 2);
  assert.equal(await go('s1', { [sk[0].id]: 'achieved', [sk[1].id]: 'emerging' }), 1);
  assert.equal(await go('s1', { [sk[2].id]: 'not_yet' }), 1);
  await bad(go('sB', { [sk[0].id]: 'achieved' }), /do not have access/); await bad(go('mum', { [sk[0].id]: 'achieved' }), /do not have access/); await bad(go('s1', {}), /at least one/); await bad(go('s1', { [sk[0].id]: 'great' }), /check constraint/);
  await bad(go('s1', { [w.A]: 'achieved' }), /not on this centre/);
  const p = await w.rpc('s1', 'child_progress', { p_child: a.id }), of = (x, i) => x.skills.find((s) => s.id === sk[i].id).status;
  assert.deepEqual([of(p, 0), of(p, 1), of(p, 2)], ['achieved', 'emerging', 'not_yet']); assert.equal(p.months.length, 6); assert.equal(p.months[5].n, 1);
  const q = await w.rpc('mum', 'parent_progress', { p_child: a.id }); assert.deepEqual([of(q, 0), of(q, 2)], ['achieved', null]); assert.ok(!JSON.stringify(q).includes('not_yet'));
  await bad(w.rpc('mum', 'parent_progress', { p_child: b.id }), /do not have access/); await bad(w.rpc('mum', 'child_progress', { p_child: a.id }), /do not have access/);
});

test('goals and reports reach only that parent', async () => {
  const g = await w.rpc('s1', 'set_goal', { p_child: a.id, p_area: 'language', p_title: 'Asks for help in words', p_target: w.plus(30), p_home_tip: 'Wait a moment before helping.' });
  await bad(w.rpc('s1', 'set_goal', { p_child: a.id, p_area: 'language', p_title: 'x', p_target: w.day }), /future/); await bad(w.rpc('sB', 'close_goal', { p_id: g.id, p_met: true, p_seen: 'x' }), /do not have access/);
  await bad(w.rpc('s1', 'close_goal', { p_id: g.id, p_met: true }), /what you saw/);
  await w.rpc('s1', 'close_goal', { p_id: g.id, p_met: true, p_seen: 'Said "help me" at lunch.' }); await bad(w.rpc('s1', 'close_goal', { p_id: g.id, p_met: false }), /already closed/);
  assert.ok((await w.rpc('mum', 'parent_milestones', { p_child: a.id })).some((m) => m.skill === 'Asks for help in words'));
  await w.rpc('s1', 'send_report', { p_child: a.id, p_title: 'Term 1', p_strengths: 'Loves books.', p_next_steps: 'Longer sentences.' });
  const [r] = (await w.rpc('mum', 'parent_progress', { p_child: a.id })).reports; assert.deepEqual([r.title, r.by], ['Term 1', 's1']); assert.ok(!JSON.stringify(r.snapshot).includes('not_yet'));
  assert.ok((await mine('mum')).some((x) => x.kind === 'report')); assert.ok(!(await mine('other')).length);
  const o = await w.rpc('s1', 'progress_overview', { p_centre: w.A }); assert.deepEqual([o[0].can, o[0].starting, o[0].total, o[0].last_report, o[1].last_seen], [1, 1, 15, w.day, null]);
  await bad(w.rpc('mum', 'progress_overview', { p_centre: w.A }), /do not have access/); for (const t of ['goals', 'progress_reports', 'skills']) assert.deepEqual(await w.select('mum', t), []);
});

test('fee reminders: right time, right amount, right person', async () => {
  const late = await invoice(a, w.plus(-12), 50000, 'L1'); await invoice(a, w.plus(-2), 20000, 'L2'); await invoice(a, w.plus(3), 10000, 'D1'); await invoice(a, w.plus(4), 10000, 'D2');
  await w.rpc('mgr', 'record_payment', { p_family: a.family_id, p_amount: 5000, p_method: 'cash' });
  const fees = async (who) => (await mine(who)).filter((x) => x.kind.startsWith('fee'));
  const f = await fees('mum'); assert.deepEqual(f.map((x) => x.kind).sort(), ['fee_due', 'fee_late']);
  const l = f.find((x) => x.kind === 'fee_late'); assert.match(l.body, /UGX 65,000 .*L1, L2/); assert.equal(l.key, `fee_late:${late}:2`); assert.match(f.find((x) => x.kind === 'fee_due').body, /UGX 10,000 .*D1/);
  assert.deepEqual(await fees('dad'), [], 'dad may not see fees'); await bad(w.rpc('dad', 'parent_seen_reminder', { p_key: l.key }), /no longer active/);
  await w.rpc('mum', 'parent_seen_reminder', { p_key: l.key }); assert.equal((await fees('mum')).find((x) => x.key === l.key).seen, true);
  assert.ok(!(await w.rpc('s1', 'centre_reminders', { p_centre: w.A })).some((x) => x.money), 'teachers do not see money');
  const rows = (await w.rpc('mgr', 'centre_reminders', { p_centre: w.A })).filter((x) => x.key === l.key); assert.deepEqual(rows.map((x) => [x.person, !!x.seen_at]), [['Mum Ada', true]]); assert.ok(!('email' in rows[0]));
  const say = (who, x = {}) => w.rpc(who, 'log_messaged', { p_child: a.id, p_contact: a.contact.id, p_key: l.key, p_channel: 'whatsapp', ...x });
  await bad(say('s1'), /Only a manager/); await bad(say('mgrB'), /do not have access/); await bad(say('mgr', { p_contact: b.contact.id }), /not on this child/);
  await say('mgr'); assert.deepEqual((await w.select('mgr', 'reminders')).map((x) => [x.invoice_id, x.stage]), [[late, 2]]);
  assert.equal((await w.rpc('mgr', 'centre_reminders', { p_centre: w.A })).find((x) => x.key === l.key).messaged_by, 'mgr');
  await w.rpc('mgr', 'set_reminder_rule', { p_centre: w.A, p_kind: 'fee_due', p_enabled: true, p_days: 4 }); assert.equal((await fees('mum')).length, 3);
  await w.rpc('mgr', 'set_reminder_rule', { p_centre: w.A, p_kind: 'fee_due', p_enabled: false, p_days: 4 }); assert.equal((await fees('mum')).length, 1);
  await bad(w.rpc('s1', 'set_reminder_rule', { p_centre: w.A, p_kind: 'fee_due', p_enabled: true, p_days: 4 }), /Only a manager/); await bad(w.rpc('mgr', 'set_reminder_rule', { p_centre: w.A, p_kind: 'x', p_enabled: true, p_days: 4 }), /no such/);
  await w.rpc('mgr', 'record_payment', { p_family: a.family_id, p_amount: 200000, p_method: 'cash' }); assert.deepEqual(await fees('mum'), [], 'paid, so it stops');
});

test('a family nobody on the app pays for is still listed, at the number the bills go to', async () => {
  const c = await w.child('Cy', { immunisation_seen: true }, { phone: '0722' }); await invoice(c, w.plus(-5), 9000, 'C1');
  const [row] = (await w.rpc('mgr', 'centre_reminders', { p_centre: w.A })).filter((x) => x.child_id === c.id);
  assert.deepEqual([row.person, row.phone, row.contact_id, row.app_access], ['Mum Cy', '0722', null, false]);
  await w.rpc('mgr', 'log_messaged', { p_child: c.id, p_contact: null, p_key: row.key, p_channel: 'sms' }); await w.rpc('mgr', 'log_messaged', { p_child: c.id, p_contact: null, p_key: row.key, p_channel: 'sms' });
  assert.equal((await w.one('select count(*)::int n from reminder_log where child_id=$1', [c.id])).n, 1);
});

test('written reminders: who may send, who gets them, and when', async () => {
  const go = (who, x = {}) => w.rpc(who, 'send_reminder', { p_centre: w.A, p_title: 'Bring a hat', p_body: 'We play outside.', p_due: w.plus(2), ...x }), has = async (who) => (await mine(who)).filter((x) => x.title === 'Bring a hat').length;
  await bad(go('s1'), /Choose one child/); await bad(go('mum', { p_child: a.id }), /do not have access/); await bad(go('sB', { p_child: a.id }), /do not have access/); await bad(go('mgr', { p_due: w.plus(-1) }), /later date/); await bad(go('mgr', { p_show_from: w.plus(5) }), /on or before/);
  await go('s1', { p_child: a.id }); assert.deepEqual([await has('mum'), await has('dad'), await has('other')], [1, 1, 0]);
  await go('mgr', { p_show_from: w.plus(1) }); assert.equal(await has('other'), 0, 'not before its day');
  const all = await go('mgr'); assert.equal(await has('other'), 1);
  await bad(w.rpc('s1', 'cancel_reminder', { p_id: all.id }), /Only a manager/); await w.rpc('mgr', 'cancel_reminder', { p_id: all.id }); assert.equal(await has('other'), 0);
});

test('reminders that come from the day itself', async () => {
  const d = await w.child('Di', {}, { email: 'other@x.test', app_access: true }), kinds = async () => (await mine('other')).filter((x) => x.child_id === d.id).map((x) => x.kind).sort();
  assert.deepEqual(await kinds(), ['immunisation']);
  await w.update('mgr', 'children', d.id, { immunisation_seen: true });
  await w.pg.query('insert into daily_updates(centre_id,child_id,day,moment,tomorrow,sent_by) values ($1,$2,$3,$4,$5,$6)', [w.A, d.id, w.plus(-1), 'Sang.', 'Bring spare clothes', w.m.s1]);
  assert.deepEqual(await kinds(), ['tomorrow']); await w.rpc('s1', 'sign_in', { p_child: d.id, p_brought_by: 'Mum' }); assert.deepEqual(await kinds(), [], 'gone once the child has arrived');
  await w.rpc('mgr', 'add_medication', { p_child: d.id, p_permission_contact: d.contact.id, p_name: 'Syrup', p_dose: '5 ml', p_route: 'mouth', p_reason: 'Cough', p_times: ['12:00'], p_starts: w.day, p_ends: w.plus(2), p_signed_on: w.day, p_form_seen: true });
  assert.deepEqual(await kinds(), ['medicine']); assert.ok(!JSON.stringify(await mine('mum')).includes('Syrup'));
});

test('spending recorded by an owner lands in the finance report', async () => {
  const go = (who) => w.rpc(who, 'record_spending', { p_centre: w.A, p_category: 'rent', p_description: 'Rent', p_amount: 900000, p_paid_on: w.day, p_receipt: 'R1' });
  await bad(go('mgr'), /Only an owner/); await bad(go('owner2'), /Only an owner/); await go('owner');
  assert.equal((await w.rpc('mgr', 'finance_report', { p_centre: w.A, p_month: w.day })).spent.rent, 900000);
});

test('nothing new is open to visitors', async () => {
  const { rows } = await w.pg.query(`select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and has_function_privilege('anon', oid, 'execute')`);
  assert.deepEqual(rows.map((r) => r.proname), ['fleet_summary']);
  await bad(w.rpc('owner', 'fleet_summary', { p_key: 'x' }), /permission denied/); await bad(w.select('mgr', 'reminder_log'), /permission denied/);
});
