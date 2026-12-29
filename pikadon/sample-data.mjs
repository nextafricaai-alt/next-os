// Invented people for the local demo. Goes through the same rules as real use.
import { runAs } from './local-db.mjs';

const KIDS = [
  // first, last, birth, room, guardian, extra
  ['Amara', 'Sample', '2026-02-11', 0, 'Joy Sample'], ['Baraka', 'Sample', '2025-12-03', 0, 'Peter Sample'],
  ['Chloe', 'Example', '2025-03-20', 1, 'Ruth Example', { allergy: ['Peanut', 'severe', 'Swelling, trouble breathing', 'Call the clinic and the parent at once'] }],
  ['Daudi', 'Example', '2025-01-15', 1, 'Moses Example'], ['Esther', 'Demo', '2024-11-02', 1, 'Grace Demo'],
  ['Femi', 'Demo', '2023-08-19', 2, 'Sarah Demo', { allergy: ['Milk', 'mild', 'Stomach pain', null] }], ['Gloria', 'Trial', '2023-05-06', 2, 'Anne Trial'],
  ['Hassan', 'Trial', '2023-02-27', 2, 'Omar Trial', { blocked: 'Banned Trial' }], ['Imani', 'Test', '2022-10-10', 2, 'Lucy Test'], ['Jonah', 'Test', '2022-07-01', 2, 'Paul Test', { sick: true }],
];

export async function seed(pg) {
  const one = async (sql, p) => (await pg.query(sql, p)).rows[0];
  const org = (await one(`insert into organisations(name) values ('Pikadon Demo') returning id`)).id;
  const A = (await one(`insert into centres(org_id,name,code,phone,address) values ($1,'Pikadon Main (demo)','MAIN','0700 000 100','Kampala') returning id`, [org])).id;
  const B = (await one(`insert into centres(org_id,name,code) values ($1,'Pikadon Second (demo)','SEC') returning id`, [org])).id;
  const users = {};
  for (const [key, name, role, centre] of [['owner', 'Olive Owner', 'owner', null], ['mgr', 'Mary Manager', 'manager', A], ['staff', 'Tom Teacher', 'staff', A], ['staffB', 'Sam Second', 'staff', B]]) {
    const email = `${key.toLowerCase()}@demo.test`;
    users[key] = (await one(`insert into auth.users(email,email_confirmed_at) values ($1,now()) returning id`, [email])).id;
    await pg.query(`insert into members(org_id,centre_id,user_id,full_name,email,role,phone) values ($1,$2,$3,$4,$5,$6,'0700 000 000')`, [org, centre, users[key], name, email, role]);
  }
  const as = (u, req) => runAs(pg, users[u], req);
  const add = (table, row) => as('mgr', { op: 'insert', table, row });
  const rooms = [];
  for (const [name, a, b, cap, ratio] of [['Babies', 0, 18, 8, 3], ['Toddlers', 18, 36, 12, 5], ['Preschool', 36, 72, 20, 10]])
    rooms.push((await add('rooms', { centre_id: A, name, min_age_months: a, max_age_months: b, capacity: cap, children_per_staff: ratio })).id);

  const { day, yesterday } = await one(`select private.centre_day($1)::text as day, (private.centre_day($1) - 1)::text as yesterday`, [A]);
  const kids = [];
  for (const [i, [first, last, dob, room, parent, extra = {}]] of KIDS.entries()) {
    const c = await add('children', { centre_id: A, room_id: rooms[room], first_name: first, last_name: last, date_of_birth: dob, start_date: '2026-09-01', allergy_status: 'none', attend_days: [1, 2, 3, 4, 5, 6, 7], photo_consent: i % 3 !== 0 });
    const contact = await add('child_contacts', { child_id: c.id, full_name: parent, relationship: 'Parent', phone: `0700 000 2${String(i).padStart(2, '0')}`, is_guardian: true, is_emergency: true, collection: 'allowed', id_seen: true });
    await add('child_contacts', { child_id: c.id, full_name: `Aunt ${last}`, relationship: 'Aunt', phone: `0700 000 3${String(i).padStart(2, '0')}`, collection: 'allowed' });
    if (extra.blocked) await add('child_contacts', { child_id: c.id, full_name: extra.blocked, relationship: 'Uncle', phone: '0700 000 999', collection: 'blocked' });
    if (extra.allergy) { const [allergen, severity, reaction, emergency_action] = extra.allergy; await add('child_allergies', { child_id: c.id, allergen, severity, reaction, emergency_action }); }
    await as('mgr', { op: 'update', table: 'children', id: c.id, row: { status: 'enrolled' } });
    if (extra.sick) await as('staff', { op: 'rpc', name: 'record_absence', args: { p_child: c.id, p_day: yesterday, p_reason: 'illness', p_symptom: 'rash', p_return_check: true } });
    kids.push({ ...c, parent, contact });
  }
  for (const c of kids.slice(0, 7)) await as('staff', { op: 'rpc', name: 'sign_in', args: { p_child: c.id, p_brought_by: c.parent, p_mood: 'happy' } });
  const log = (list, kind, details, note) => as('staff', { op: 'rpc', name: 'log_entries', args: { p_children: list.map((c) => c.id), p_kind: kind, p_details: details, p_note: note } });
  await log(kids.slice(1, 6), 'meal', { meal: 'breakfast', ate: 'most', served: 'Millet porridge', allergy_checked: true });
  await log([kids[0]], 'nap', {});
  await log([kids[1]], 'nappy', { state: 'wet' });
  await log([kids[5]], 'activity', {}, 'Built a six-block tower alone and counted the blocks.');
  await as('staff', { op: 'rpc', name: 'sign_out', args: { p_child: kids[6].id, p_contact: kids[6].contact.id, p_identity_checked: true } });
  await as('staff', { op: 'rpc', name: 'report_incident', args: { p_centre: A, p_child: kids[3].id, p_occurred_at: new Date().toISOString(), p_type: 'injury', p_severity: 2, p_location: 'Play yard', p_description: 'Tripped on the step and grazed the left knee.', p_action: 'Cleaned the graze and applied a plaster.' } });
  const med = (args) => as('mgr', { op: 'rpc', name: 'add_medication', args: { p_starts: day, p_ends: day, p_signed_on: day, p_form_seen: true, ...args } });
  await med({ p_child: kids[4].id, p_permission_contact: kids[4].contact.id, p_name: 'Sample antibiotic', p_dose: '5 ml', p_route: 'mouth', p_reason: 'Ear infection', p_times: ['12:00', '16:00'], p_min_hours: 3, p_storage: 'Office fridge', p_instructions: 'With food.' });
  await med({ p_child: kids[5].id, p_permission_contact: kids[5].contact.id, p_name: 'Sample inhaler', p_dose: '2 puffs', p_route: 'inhaler', p_reason: 'Asthma', p_when_needed: 'Wheezing or trouble breathing', p_min_hours: 4, p_max_per_day: 3, p_storage: 'Room first-aid shelf' });
  await add('children', { centre_id: A, first_name: 'Kato', last_name: 'Enquiry', date_of_birth: '2024-06-14', source: 'Referral' });
  await add('children', { centre_id: A, first_name: 'Lena', last_name: 'Waiting', date_of_birth: '2025-06-14', status: 'waitlist' });
}
