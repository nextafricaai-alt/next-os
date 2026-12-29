import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, runAs } from '../local-db.mjs';

let pg, A, B, child, mum, uncle, day, addDay;
const u = {}, m = {};
const rpc = (who, name, args) => runAs(pg, who && u[who], { op: 'rpc', name, args });
const select = (who, table, filters) => runAs(pg, who && u[who], { op: 'select', table, filters });
const insert = (who, table, row) => runAs(pg, u[who], { op: 'insert', table, row });
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];

before(async () => {
  ({ pg } = await openDb());
  const org = (await one(`insert into organisations(name) values ('P') returning id`)).id;
  const centre = async (code) => (await one(`insert into centres(org_id,name,code) values ($1,$2,$2) returning id`, [org, code])).id;
  A = await centre('AAA'); B = await centre('BBB');
  for (const [k, c, role] of [['mgr', A, 'manager'], ['mgr2', A, 'manager'], ['s1', A, 'staff'], ['s2', A, 'staff'], ['other', B, 'staff'], ['nologin', A, 'staff']]) {
    if (k !== 'nologin') u[k] = (await one(`insert into auth.users(email,email_confirmed_at) values ($1,now()) returning id`, [k + '@x.test'])).id;
    m[k] = (await one(`insert into members(org_id,centre_id,user_id,full_name,email,role) values ($1,$2,$3,$4,$5,$6) returning id`, [org, c, u[k] ?? null, k, k + '@x.test', role])).id;
  }
  const room = (await insert('mgr', 'rooms', { centre_id: A, name: 'R', capacity: 9, children_per_staff: 5 })).id;
  child = (await insert('mgr', 'children', { centre_id: A, room_id: room, first_name: 'Ama', last_name: 'T', date_of_birth: '2024-01-01', start_date: '2026-01-01', allergy_status: 'none' })).id;
  mum = (await insert('mgr', 'child_contacts', { child_id: child, full_name: 'Mum', relationship: 'Mother', phone: '1', is_guardian: true, is_emergency: true, collection: 'allowed' })).id;
  uncle = (await insert('mgr', 'child_contacts', { child_id: child, full_name: 'Uncle', relationship: 'Uncle', phone: '2', collection: 'allowed' })).id;
  await runAs(pg, u.mgr, { op: 'update', table: 'children', id: child, row: { status: 'enrolled' } });
  day = (await one(`select private.centre_day($1)::text d`, [A])).d;
  addDay = (n) => new Date(Date.parse(day + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
});

const base = (x = {}) => ({ p_child: child, p_name: 'Amoxicillin', p_dose: '5 ml', p_route: 'mouth', p_reason: 'Ear infection', p_starts: day, p_ends: addDay(5),
  p_permission_contact: mum, p_signed_on: day, p_form_seen: true, p_times: ['04:00', '00:30', '04:00'], p_min_hours: 3, ...x });
const needed = (x = {}) => base({ p_name: 'Paracetamol', p_times: [], p_when_needed: 'Fever', p_min_hours: 4, p_max_per_day: 2, ...x });
const give = (med, x = {}) => ({ p_medication: med, p_outcome: 'given', p_witness: m.s2, p_checked: true, ...x });

test('a medicine needs a manager and a guardian\'s signed form', async () => {
  await assert.rejects(rpc('s1', 'add_medication', base()), /Only a manager/);
  await assert.rejects(rpc('other', 'add_medication', base()), /access/);
  await assert.rejects(rpc('mgr', 'add_medication', base({ p_permission_contact: uncle })), /parent or guardian/);
  await assert.rejects(rpc('mgr', 'add_medication', base({ p_form_seen: false })), /signed permission form/);
  await assert.rejects(rpc('mgr', 'add_medication', base({ p_signed_on: addDay(1) })), /date the form was signed/);
  await assert.rejects(rpc('mgr', 'add_medication', base({ p_starts: addDay(-2) })), /on or before the start/);
  await assert.rejects(rpc('mgr', 'add_medication', base({ p_ends: addDay(-1) })), /dates/);
  await assert.rejects(rpc('mgr', 'add_medication', needed({ p_min_hours: null })), /hours between/);
  const med = await rpc('mgr', 'add_medication', base());
  assert.deepEqual(med.times, ['00:30:00', '04:00:00']);
  assert.equal(med.max_per_day, 2);
  assert.equal(med.permission_by_name, 'Mum');
});

test('nobody can write or read around the rules', async () => {
  await assert.rejects(insert('mgr', 'medications', { child_id: child, name: 'x' }), /permission denied/);
  await assert.rejects(insert('mgr', 'medication_doses', { child_id: child }), /permission denied/);
  await assert.rejects(select(null, 'medications'), /permission denied/);
  await assert.rejects(rpc(null, 'record_dose', give(child)), /permission denied/);
  assert.deepEqual(await select('other', 'medications'), []);
});

test('a planned dose: signed in, checked, witnessed, and never twice', async () => {
  const med = (await rpc('mgr', 'add_medication', base())).id, slot = { p_slot: '00:30' };
  await assert.rejects(rpc('s1', 'record_dose', give(med, slot)), /not signed in/);
  await rpc('s1', 'sign_in', { p_child: child, p_brought_by: 'Mum' });
  await assert.rejects(rpc('s1', 'record_dose', give(med)), /planned times/);
  await assert.rejects(rpc('s1', 'record_dose', give(med, { p_slot: '09:00' })), /planned times/);
  await assert.rejects(rpc('s1', 'record_dose', give(med, { ...slot, p_checked: false })), /Check the child/);
  for (const w of [null, m.s1]) await assert.rejects(rpc('s1', 'record_dose', give(med, { ...slot, p_witness: w })), /second staff member/);
  for (const w of [m.other, m.nologin]) await assert.rejects(rpc('s1', 'record_dose', give(med, { ...slot, p_witness: w })), /witness must be active staff/);
  await assert.rejects(rpc('s1', 'record_dose', give(med, { ...slot, p_at: '2099-01-01T00:00Z' })), /not in the future/);
  await assert.rejects(rpc('s1', 'record_dose', give(med, { ...slot, p_at: new Date(Date.now() - 3600e3).toISOString() })), /not signed in|must be today/);
  await assert.rejects(rpc('s1', 'record_dose', { p_medication: med, p_outcome: 'refused', ...slot }), /Say why/);
  await rpc('s1', 'record_dose', { p_medication: med, p_outcome: 'refused', ...slot, p_note: 'Spat out' });
  const d = await rpc('s1', 'record_dose', give(med, slot));
  assert.equal(d.dose, '5 ml');
  await assert.rejects(rpc('s2', 'record_dose', give(med, { ...slot, p_witness: m.s1 })), /already recorded/);
  await assert.rejects(rpc('other', 'record_dose', give(med, { p_slot: '04:00' })), /access/);
  await rpc('s1', 'record_dose', { p_medication: med, p_outcome: 'missed', p_slot: '04:00', p_note: 'Bottle not sent' });

  await assert.rejects(rpc('s1', 'witness_dose', { p_id: d.id, p_agree: true }), /named witness/);
  await assert.rejects(rpc('mgr', 'witness_dose', { p_id: d.id, p_agree: true }), /named witness/);
  assert.ok((await rpc('s2', 'witness_dose', { p_id: d.id, p_agree: true })).witnessed_at);
  await assert.rejects(rpc('s2', 'witness_dose', { p_id: d.id, p_agree: false, p_note: 'x' }), /no longer needs/);
  await assert.rejects(rpc('mgr', 'resolve_dose', { p_id: d.id, p_note: 'x' }), /does not need/);
});

test('planned doses cannot be early or too close together', async () => {
  await assert.rejects(rpc('mgr', 'add_medication', base({ p_min_hours: null })), /fewest hours/);
  await assert.rejects(rpc('mgr', 'add_medication', base({ p_min_hours: 4 })), /closer together/);
  const { t } = await one(`select to_char(now() at time zone 'Africa/Kampala', 'HH24:MI') t`);
  const med = (await rpc('mgr', 'add_medication', base({ p_times: ['00:00', '00:30'], p_min_hours: 0.5 }))).id;
  await rpc('s1', 'record_dose', give(med, { p_slot: '00:00' }));
  await assert.rejects(rpc('s1', 'record_dose', give(med, { p_slot: '00:30' })), /Too soon/, 'a late dose pushes back the next');
  if (t < '22:50') {
    const late = (await rpc('mgr', 'add_medication', base({ p_times: ['23:59'], p_min_hours: null }))).id;
    await assert.rejects(rpc('s1', 'record_dose', give(late, { p_slot: '23:59' })), /Too early/);
    await rpc('s1', 'record_dose', { p_medication: late, p_outcome: 'missed', p_slot: '23:59', p_note: 'Going home early' });
  }
});

test('as-needed doses respect the gap and the daily limit', async () => {
  const med = (await rpc('mgr', 'add_medication', needed())).id;
  const first = await rpc('s1', 'record_dose', give(med));
  await assert.rejects(rpc('s1', 'record_dose', give(med)), /Too soon.*4 hours apart/);
  await assert.rejects(rpc('s1', 'record_dose', { p_medication: med, p_outcome: 'missed', p_note: 'x' }), /planned dose/);
  await assert.rejects(rpc('s1', 'void_dose', { p_id: first.id, p_reason: 'x' }), /Only a manager/);
  await assert.rejects(rpc('mgr', 'void_dose', { p_id: first.id, p_reason: '' }), /reason/);
  await rpc('mgr', 'void_dose', { p_id: first.id, p_reason: 'Wrong child' });
  await rpc('s1', 'record_dose', give(med));
  // A dose late yesterday still counts towards the gap.
  const late = (await rpc('mgr', 'add_medication', needed({ p_min_hours: 48 }))).id;
  await pg.query(`insert into medication_doses(medication_id,centre_id,child_id,day,outcome,at,given_by,witness_id) values ($1,$2,$3,$4,'given',now()-interval '20 hours',$5,$6)`, [late, A, child, addDay(-1), m.s1, m.s2]);
  await assert.rejects(rpc('s1', 'record_dose', give(late)), /Too soon/);
  const max = (await rpc('mgr', 'add_medication', needed({ p_min_hours: 0.1, p_max_per_day: 1 }))).id;
  await pg.query(`insert into medication_doses(medication_id,centre_id,child_id,day,outcome,at,given_by,witness_id) values ($1,$2,$3,$4,'given',now()-interval '2 hours',$5,$6)`, [max, A, child, day, m.s1, m.s2]);
  await assert.rejects(rpc('s1', 'record_dose', give(max)), /most allowed/);
});

test('a disputed or unsigned dose needs a different manager to review it', async () => {
  const med = (await rpc('mgr', 'add_medication', needed())).id;
  const d = await rpc('mgr', 'record_dose', give(med));
  await assert.rejects(rpc('s2', 'witness_dose', { p_id: d.id, p_agree: false }), /what was different/);
  await rpc('s2', 'witness_dose', { p_id: d.id, p_agree: false, p_note: 'It was 10 ml' });
  await assert.rejects(rpc('s1', 'resolve_dose', { p_id: d.id, p_note: 'ok' }), /Only a manager/);
  await assert.rejects(rpc('mgr', 'resolve_dose', { p_id: d.id, p_note: 'ok' }), /Another manager/);
  assert.ok((await rpc('mgr2', 'resolve_dose', { p_id: d.id, p_note: 'Parent called' })).resolved_at);
});

test('stopped, future or expired medicines cannot be given', async () => {
  const med = (await rpc('mgr', 'add_medication', needed())).id;
  await assert.rejects(rpc('s1', 'stop_medication', { p_id: med, p_reason: 'x' }), /Only a manager/);
  await rpc('mgr', 'stop_medication', { p_id: med, p_reason: 'Parent asked' });
  await assert.rejects(rpc('s1', 'record_dose', give(med)), /was stopped/);
  const soon = (await rpc('mgr', 'add_medication', needed({ p_starts: addDay(1) }))).id;
  await assert.rejects(rpc('s1', 'record_dose', give(soon)), /does not cover today/);
  const old = (await rpc('mgr', 'add_medication', needed())).id;
  await pg.query(`update medications set starts_on = $2, ends_on = $3 where id = $1`, [old, addDay(-9), addDay(-1)]);
  await assert.rejects(rpc('s1', 'record_dose', give(old)), /does not cover today/);
});

test('medication changes are in the activity record', async () => {
  const log = await select('mgr', 'audit_log', [['table_name', 'eq', 'medication_doses']]);
  assert.ok(log.length > 5 && log.some((x) => x.member_id === m.s2));
});
