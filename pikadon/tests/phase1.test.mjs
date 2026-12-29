import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, runAs } from '../local-db.mjs';

let pg;
const u = {}, m = {};
let org, org2, A, B, C, roomA, roomB, child, contact, blocked;

const as = (who, req) => runAs(pg, u[who], req);
const rpc = (who, name, args) => as(who, { op: 'rpc', name, args });
const select = (who, table, filters) => as(who, { op: 'select', table, filters });
const insert = (who, table, row) => as(who, { op: 'insert', table, row });
const update = (who, table, id, row) => as(who, { op: 'update', table, id, row });
const del = (who, table, id) => as(who, { op: 'delete', table, id });
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];

async function enrolledChild(who, centre, room, extra = {}) {
  const c = await insert(who, 'children', { centre_id: centre, room_id: room, first_name: 'Test', last_name: 'Child',
    date_of_birth: '2024-01-10', start_date: '2026-01-05', allergy_status: 'none', ...extra });
  const k = await insert(who, 'child_contacts', { child_id: c.id, full_name: 'Mama Test', relationship: 'Mother',
    phone: '0700000001', is_guardian: true, is_emergency: true, collection: 'allowed' });
  return { c: await update(who, 'children', c.id, { status: 'enrolled' }), k };
}

before(async () => {
  ({ pg } = await openDb());
  org = (await one(`insert into organisations(name) values ('Pikadon') returning id`)).id;
  org2 = (await one(`insert into organisations(name) values ('Other') returning id`)).id;
  A = (await one(`insert into centres(org_id,name,code) values ($1,'A','AAA') returning id`, [org])).id;
  B = (await one(`insert into centres(org_id,name,code) values ($1,'B','BBB') returning id`, [org])).id;
  C = (await one(`insert into centres(org_id,name,code) values ($1,'C','AAA') returning id`, [org2])).id;
  const add = async (key, o, centre, role) => {
    u[key] = (await one(`insert into auth.users(email,email_confirmed_at) values ($1,now()) returning id`, [key + '@x.test'])).id;
    m[key] = (await one(`insert into members(org_id,centre_id,full_name,email,role) values ($1,$2,$3,$4,$5) returning id`,
      [o, centre, key, key.toUpperCase() + '@x.test', role])).id;
    await rpc(key, 'claim_membership', {});
  };
  await add('owner', org, null, 'owner');
  await add('mgrA', org, A, 'manager');
  await add('staffA', org, A, 'staff');
  await add('staffB', org, B, 'staff');
  await add('owner2', org2, null, 'owner');
  roomA = (await insert('mgrA', 'rooms', { centre_id: A, name: 'Toddlers', capacity: 10, children_per_staff: 5 })).id;
  roomB = (await insert('owner', 'rooms', { centre_id: B, name: 'Babies', capacity: 6, children_per_staff: 3 })).id;
  const r = await enrolledChild('mgrA', A, roomA);
  child = r.c.id; contact = r.k.id;
  blocked = (await insert('mgrA', 'child_contacts', { child_id: child, full_name: 'Banned Person', relationship: 'Uncle',
    phone: '0700000009', collection: 'blocked' })).id;
});

test('without a login nothing can be read or run', async () => {
  for (const t of ['children', 'members', 'child_contacts', 'audit_log']) {
    await assert.rejects(runAs(pg, null, { op: 'select', table: t }), /permission denied/);
  }
  await assert.rejects(runAs(pg, null, { op: 'rpc', name: 'sign_in', args: { p_child: child, p_brought_by: 'x' } }), /permission denied/);
});

test('a login with no staff record sees nothing', async () => {
  u.stranger = (await one(`insert into auth.users(email,email_confirmed_at) values ('s@x.test',now()) returning id`)).id;
  assert.deepEqual(await rpc('stranger', 'claim_membership', {}), []);
  for (const t of ['children', 'members', 'centres', 'organisations', 'incidents']) assert.deepEqual(await select('stranger', t), []);
});

test('an unconfirmed email cannot take over a staff record', async () => {
  await insert('owner', 'members', { org_id: org, centre_id: A, full_name: 'New', email: 'new@x.test', role: 'staff' });
  u.fake = (await one(`insert into auth.users(email) values ('new@x.test') returning id`)).id;
  assert.deepEqual(await rpc('fake', 'claim_membership', {}), []);
});

test('centres and organisations are kept apart', async () => {
  assert.equal((await select('mgrA', 'children')).length, 1);
  assert.equal((await select('staffA', 'children')).length, 1);
  for (const w of ['staffB', 'owner2']) {
    for (const t of ['children', 'child_contacts', 'child_allergies', 'attendance', 'daily_entries']) assert.deepEqual(await select(w, t), []);
    await assert.rejects(rpc(w, 'sign_in', { p_child: child, p_brought_by: 'x' }), /access/);
    await assert.rejects(rpc(w, 'enrolment_gaps', { p_child: child }), /access/);
    await assert.rejects(update(w, 'children', child, { first_name: 'Hacked' }), /Nothing was changed/);
  }
  await assert.rejects(insert('mgrA', 'children', { centre_id: B, first_name: 'x', last_name: 'y' }), /row-level security/);
  await assert.rejects(update('mgrA', 'children', child, { centre_id: B, room_id: roomB }), /row-level security/);
  await assert.rejects(update('mgrA', 'children', child, { room_id: roomB }), /another centre/);
});

test('staff cannot change files, rooms, staff or their own role', async () => {
  await assert.rejects(update('staffA', 'children', child, { first_name: 'x' }), /Nothing was changed/);
  await assert.rejects(insert('staffA', 'child_contacts', { child_id: child, full_name: 'x', relationship: 'x', phone: '1', collection: 'allowed' }), /row-level security/);
  await assert.rejects(update('staffA', 'child_contacts', blocked, { collection: 'allowed' }), /Nothing was changed/);
  await assert.rejects(update('staffA', 'members', m.staffA, { role: 'manager' }), /Nothing was changed/);
  await assert.rejects(insert('staffA', 'rooms', { centre_id: A, name: 'x', capacity: 1, children_per_staff: 1 }), /row-level security/);
});

test('managers cannot promote anyone or reach other centres', async () => {
  await assert.rejects(update('mgrA', 'members', m.staffA, { role: 'manager' }), /row-level security/);
  await assert.rejects(update('mgrA', 'members', m.mgrA, { role: 'manager', centre_id: null }), /Nothing was changed/);
  await assert.rejects(insert('mgrA', 'members', { org_id: org, centre_id: B, full_name: 'x', email: 'q@x.test', role: 'staff' }), /row-level security/);
  await assert.rejects(insert('owner2', 'members', { org_id: org, centre_id: null, full_name: 'x', email: 'q@x.test', role: 'owner' }), /row-level security/);
  await assert.rejects(update('owner', 'members', m.staffA, { user_id: u.stranger }), /permission denied/);
});

test('the last owner cannot be removed', async () => {
  await assert.rejects(update('owner', 'members', m.owner, { active: false }), /at least one active owner/);
});

test('records cannot be written around the actions', async () => {
  await assert.rejects(insert('owner', 'attendance', { centre_id: A, child_id: child, day: '2026-01-01' }), /permission denied/);
  await assert.rejects(insert('owner', 'daily_entries', { centre_id: A, child_id: child, day: '2026-01-01', kind: 'note' }), /permission denied/);
  await assert.rejects(del('owner', 'children', child), /permission denied/);
  await assert.rejects(del('owner', 'audit_log', 1), /permission denied/);
});

test('enrolment is blocked until the file is complete', async () => {
  const c = await insert('mgrA', 'children', { centre_id: A, first_name: 'Half', last_name: 'Done' });
  await assert.rejects(update('mgrA', 'children', c.id, { status: 'enrolled' }), /Allergy check.*allowed to collect.*emergency/);
  assert.equal((await rpc('mgrA', 'enrolment_gaps', { p_child: c.id })).length, 7);
  await assert.rejects(rpc('staffA', 'sign_in', { p_child: c.id, p_brought_by: 'Mum' }), /not enrolled/);
  await assert.rejects(del('mgrA', 'child_contacts', contact), /must have/);
  await assert.rejects(update('mgrA', 'child_contacts', contact, { collection: 'no' }), /allowed to collect/);
});

test('pickup: only a listed, checked person, or a manager with confirmation', async () => {
  await rpc('staffA', 'sign_in', { p_child: child, p_brought_by: 'Mama Test', p_mood: 'happy' });
  await assert.rejects(rpc('staffA', 'sign_in', { p_child: child, p_brought_by: 'Mama Test' }), /already signed in/);
  await assert.rejects(update('mgrA', 'children', child, { status: 'left' }), /Sign them out/);
  await assert.rejects(rpc('staffA', 'sign_out', { p_child: child, p_contact: contact }), /identity/);
  await assert.rejects(rpc('mgrA', 'sign_out', { p_child: child, p_contact: blocked, p_identity_checked: true }), /not allowed/);
  await assert.rejects(rpc('staffA', 'sign_out', { p_child: child, p_identity_checked: true, p_other_name: 'Aunt', p_confirmed_by: 'call' }), /Only a manager/);
  await assert.rejects(rpc('mgrA', 'sign_out', { p_child: child, p_identity_checked: true, p_other_name: 'Aunt' }), /how the parent confirmed/);
  await assert.rejects(rpc('mgrA', 'sign_out', { p_child: child, p_identity_checked: true, p_other_name: ' banned person ', p_confirmed_by: 'call' }), /must not collect/);
  const r = await rpc('staffA', 'sign_out', { p_child: child, p_contact: contact, p_identity_checked: true });
  assert.equal(r.collected_by_name, 'Mama Test');
  await assert.rejects(rpc('staffA', 'sign_out', { p_child: child, p_contact: contact, p_identity_checked: true }), /no open sign-in/);
  await assert.rejects(rpc('staffA', 'correct_attendance', { p_id: r.id, p_in: r.signed_in_at, p_out: r.signed_out_at, p_collected_by: 'x', p_reason: 'x' }), /Only a manager/);
  await assert.rejects(rpc('mgrA', 'correct_attendance', { p_id: r.id, p_in: r.signed_in_at, p_out: r.signed_out_at, p_collected_by: 'x', p_reason: ' ' }), /reason/);
});

test('food needs an allergy check; naps, voids and deadlines behave', async () => {
  const { c, k } = await enrolledChild('mgrA', A, roomA, { first_name: 'Nut' });
  await assert.rejects(insert('mgrA', 'child_allergies', { child_id: c.id, allergen: 'Peanut', severity: 'severe' }), /check constraint/);
  const al = await insert('mgrA', 'child_allergies', { child_id: c.id, allergen: 'Peanut', severity: 'severe', emergency_action: 'Call clinic' });
  assert.equal((await select('staffA', 'children', [['id', 'eq', c.id]]))[0].allergy_status, 'has');
  await assert.rejects(del('mgrA', 'child_allergies', al.id), /Allergy details/);
  const meal = { p_children: [c.id], p_kind: 'meal', p_details: { meal: 'lunch', ate: 'all' } };
  await assert.rejects(rpc('staffA', 'log_entries', meal), /not signed in/);
  await rpc('staffA', 'sign_in', { p_child: c.id, p_brought_by: 'Mama' });
  await assert.rejects(rpc('staffA', 'log_entries', meal), /allergy check/);
  await assert.rejects(rpc('staffA', 'log_entries', { ...meal, p_children: [] }), /at least one/);
  const [e] = await rpc('staffA', 'log_entries', { ...meal, p_details: { ...meal.p_details, allergy_checked: true } });
  await assert.rejects(rpc('staffA', 'log_entries', { p_children: [c.id], p_kind: 'nap', p_at: '2099-01-01T00:00:00Z' }), /future/);
  await rpc('staffA', 'log_entries', { p_children: [c.id], p_kind: 'nap' });
  await assert.rejects(rpc('staffA', 'log_entries', { p_children: [c.id], p_kind: 'nap' }), /already asleep/);
  await assert.rejects(rpc('staffB', 'void_entry', { p_id: e.id, p_reason: 'x' }), /not found/);
  await assert.rejects(rpc('staffA', 'void_entry', { p_id: e.id, p_reason: '' }), /reason/);
  assert.ok((await rpc('staffA', 'void_entry', { p_id: e.id, p_reason: 'Wrong child' })).voided_at);
  await rpc('staffA', 'sign_out', { p_child: c.id, p_contact: k.id, p_identity_checked: true });
  const naps = await select('staffA', 'daily_entries', [['child_id', 'eq', c.id], ['kind', 'eq', 'nap']]);
  assert.ok(naps[0].ended_at, 'leaving ends the nap');
});

test('a sick child needs a return check', async () => {
  const { c } = await enrolledChild('mgrA', A, roomA, { first_name: 'Sick' });
  await assert.rejects(rpc('staffA', 'record_absence', { p_child: c.id, p_day: '2026-12-01', p_reason: 'illness' }), /symptom/);
  await rpc('staffA', 'record_absence', { p_child: c.id, p_day: '2026-12-01', p_reason: 'illness', p_symptom: 'Rash', p_return_check: true });
  await assert.rejects(rpc('staffA', 'sign_in', { p_child: c.id, p_brought_by: 'Mama' }), /Return check/);
  await rpc('staffA', 'sign_in', { p_child: c.id, p_brought_by: 'Mama', p_return_checked: true });
  assert.ok((await select('staffA', 'absences', [['child_id', 'eq', c.id]]))[0].return_checked_at);
});

test('a forgotten sign-out can be corrected by a manager, on its own day only', async () => {
  const { c } = await enrolledChild('mgrA', A, roomA, { first_name: 'Forgot' });
  const r = await one(`insert into attendance(centre_id,child_id,day,signed_in_at,signed_in_by,brought_by)
    values ($1,$2,'2026-12-01','2026-12-01T08:00+03',$3,'Mama') returning id`, [A, c.id, m.staffA]);
  await assert.rejects(rpc('staffA', 'sign_in', { p_child: c.id, p_brought_by: 'Mama' }), /already signed in/);
  const fix = { p_id: r.id, p_in: '2026-12-01T08:00+03', p_collected_by: 'Mama', p_reason: 'Forgot' };
  await assert.rejects(rpc('mgrA', 'correct_attendance', { ...fix, p_out: '2026-12-02T08:00+03' }), /on the day/);
  await rpc('mgrA', 'correct_attendance', { ...fix, p_out: '2026-12-01T17:00+03' });
  await rpc('staffA', 'sign_in', { p_child: c.id, p_brought_by: 'Mama' });
});

test('incidents: private, numbered, and closed only when finished', async () => {
  const base = { p_centre: A, p_child: child, p_occurred_at: new Date(Date.now() - 60000).toISOString(), p_type: 'injury',
    p_severity: 2, p_location: 'Yard', p_description: 'Fell', p_action: 'Cleaned' };
  const i = await rpc('staffA', 'report_incident', base);
  assert.match(i.ref, /^INC-AAA-\d{8}-01$/);
  await rpc('mgrA', 'report_incident', { ...base, p_type: 'safeguarding', p_severity: 4 });
  assert.equal((await select('staffA', 'incidents')).length, 1, 'staff see only their own reports');
  assert.equal((await select('mgrA', 'incidents')).length, 2);
  assert.match((await rpc('owner2', 'report_incident', { ...base, p_centre: C, p_child: null })).ref, /^INC-AAA-\d{8}-03$/);
  await assert.rejects(rpc('owner2', 'report_incident', { ...base, p_centre: C }), /another centre/);
  await assert.rejects(rpc('mgrA', 'close_incident', { p_id: i.id, p_root_cause: 'x', p_prevention: 'y' }), /parent was informed/);
  await assert.rejects(rpc('staffA', 'incident_parent_informed', { p_id: i.id, p_name: 'Mama' }), /Only a manager/);
  await rpc('mgrA', 'incident_parent_informed', { p_id: i.id, p_name: 'Mama' });
  await rpc('mgrA', 'close_incident', { p_id: i.id, p_root_cause: 'Wet floor', p_prevention: 'Mat' });
});

test('changes are recorded with who made them', async () => {
  await update('mgrA', 'children', child, { dietary_needs: 'No pork' });
  const log = await select('mgrA', 'audit_log', [['row_id', 'eq', child], ['action', 'eq', 'update']]);
  const last = log.find((x) => x.after.dietary_needs === 'No pork');
  assert.equal(last.member_id, m.mgrA);
  assert.deepEqual(await select('staffA', 'audit_log'), []);
  assert.deepEqual(await select('owner2', 'audit_log', [['row_id', 'eq', child]]), []);
});

test('a deactivated person loses access at once', async () => {
  await update('mgrA', 'members', m.staffA, { active: false });
  assert.deepEqual(await select('staffA', 'children'), []);
  assert.deepEqual(await rpc('staffA', 'claim_membership', {}), []);
});
