// Invented people for the local demo. Goes through the same rules as real use.
import { runAs } from './engine.mjs';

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
  // Parents: two logins, messages, an update, a milestone and a notice.
  for (const [i, email] of [[0, 'joy@demo.test'], [5, 'sarah@demo.test']]) {
    users[email] = (await one('insert into auth.users(email,email_confirmed_at) values ($1,now()) returning id', [email])).id;
    await as('mgr', { op: 'update', table: 'child_contacts', id: kids[i].contact.id, row: { email, app_access: true, sees_fees: true } });
  }
  const say = (u, name, args) => as(u, { op: 'rpc', name, args });
  await say('sarah@demo.test', 'parent_send', { p_child: kids[5].id, p_body: 'Good morning. Femi slept badly last night, so he may be tired today.' });
  await say('staff', 'send_update', { p_child: kids[1].id, p_moment: 'Baraka laughed every time the ball rolled back to him.' });
  await say('staff', 'record_milestone', { p_child: kids[5].id, p_area: 'thinking', p_skill: 'Counts to six', p_status: 'achieved', p_evidence: 'Counted the blocks in his tower without help.' });
  await say('mgr', 'send_notice', { p_centre: A, p_title: 'Closed on 1 January', p_body: 'We are closed on New Year\'s Day and open again on 2 January.' });

  // Staff and operations.
  const { rows: team } = await pg.query('select id, role, user_id from members where centre_id = $1 order by role', [A]);
  const teacher = team.find((p) => p.role === 'staff').id, manager = team.find((p) => p.role === 'manager').id, dow = new Date(day + 'T00:00Z').getUTCDay() || 7, plus = (n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10), monday = plus(1 - dow);
  for (let i = dow - 1; i < 5; i++) for (const [who, a, b] of [[teacher, '07:30', '15:30'], [manager, '09:30', '17:30']]) await say('mgr', 'save_shift', { p_centre: A, p_member: who, p_day: plus(i + 1 - dow), p_starts: a, p_ends: b });
  if (dow <= 5) await say('mgr', 'publish_rota', { p_centre: A, p_week: monday });
  await say('staff', 'clock_in', { p_centre: A, p_room: rooms[1] });
  await say('staff', 'request_leave', { p_centre: A, p_kind: 'annual', p_from: plus(30), p_to: plus(32), p_note: 'Family wedding' });
  await say('mgr', 'add_standard_tasks', { p_centre: A });
  for (const [name, unit, minimum, n, supplier] of [['Nappies, size 4', 'packs', 6, 4, 'Sample Supplies'], ['Wipes', 'packs', 10, 24, 'Sample Supplies'], ['Hand soap', 'bottles', 4, 9, null], ['Rice', 'kg', 20, 55, 'Sample Market']]) {
    const item = await add('stock_items', { centre_id: A, name, unit, minimum, supplier });
    await say('mgr', 'move_stock', { p_item: item.id, p_kind: 'count', p_quantity: n, p_note: 'First count' });
  }
  for (let wk = 1; wk <= 4; wk++) for (let d = 1; d <= 7; d++) for (const [meal, dish, contains] of [['breakfast', d % 2 ? 'Millet porridge' : 'Bread and egg', d % 2 ? 'milk' : 'wheat, egg'], ['morning_snack', 'Banana', null], ['lunch', d % 2 ? 'Rice and groundnut stew' : 'Matooke and beans', d % 2 ? 'peanut' : null], ['afternoon_snack', 'Fruit and yoghurt', 'milk']])
    await say('mgr', 'set_menu', { p_centre: A, p_week: wk, p_weekday: d, p_meal: meal, p_dish: dish, p_contains: contains });
  await say('staff', 'record_kitchen_check', { p_centre: A, p_kind: 'fridge', p_ok: true, p_reading: '4' });
  await say('mgr', 'record_drill', { p_centre: A, p_kind: 'fire', p_day: plus(-12), p_minutes: 3.5, p_everyone: true });
  await say('mgr', 'request_expense', { p_centre: A, p_category: 'materials', p_description: 'Nappies, 10 packs', p_estimate: 350000 });

  for (const [title, days, who] of [['Operating licence', 200], ['Fire safety certificate', 12], ['Insurance', 48], ['First aid', 300, teacher], ['Background check', -3, teacher]]) await add('compliance_items', { centre_id: A, title, expires_on: plus(days), member_id: who || null });
  await say('owner', 'set_budget', { p_centre: A, p_month: day, p_amounts: { income: 6000000, salaries: 2500000, food: 700000, materials: 300000 } });

  // Money: invented prices, a fortnight of past days, one overdue invoice and one payment.
  const rpc = (u, name, args) => as(u, { op: 'rpc', name, args });
  const back = (n) => new Date(Date.parse(day) - n * 864e5).toISOString().slice(0, 10);
  await rpc('owner', 'set_rate_card', { p_centre: A, p_from: '2026-01-01', p_card: { hourly_rate: 8000, half_day_price: 25000, half_day_hours: 5, full_day_price: 40000, full_day_hours: 10, monthly_price: 700000, registration_fee: 100000, sibling_discount: 10, grace_minutes: 10, round_minutes: 30, late_grace_minutes: 10, late_fee: 5000, late_every_minutes: 15, due_days: 7, pay_to: 'Sample mobile money number, name Pikadon Demo' } });
  for (const [i, c] of kids.slice(0, 9).entries()) await rpc('mgr', 'set_plan', { p_child: c.id, p_plan: ['full_day', 'full_day', 'hourly', 'half_day', 'monthly'][i % 5], p_from: back(30) });
  const visits = async (from, to) => { for (let n = from; n >= to; n--) for (const [i, c] of kids.slice(0, 9).entries()) await pg.query(`insert into attendance(centre_id,child_id,day,signed_in_at,signed_in_by,brought_by,signed_out_at,signed_out_by,collected_by_name)
    select $1,$2,$3::text::date,($3::text||' 07:40')::timestamp at time zone 'Africa/Kampala',m.id,$4,($3::text||' '||$5::text)::timestamp at time zone 'Africa/Kampala',m.id,$4 from members m where m.user_id=$6`, [A, c.id, back(n), c.parent, ['16:50', '12:30', '11:10', '12:40', '17:20'][(i + n) % 5], users.staff]); };
  await visits(28, 24);
  await rpc('mgr', 'issue_invoices', { p_centre: A, p_cycle: 'monthly', p_up_to: back(24) });
  await pg.query('update invoices set issued_on = $1, due_on = $2', [back(23), back(16)]);
  const { rows: old } = await pg.query('select family_id, total from invoices order by number');
  for (const [i, x] of old.entries()) if (i > 1) await rpc('mgr', 'record_payment', { p_family: x.family_id, p_amount: x.total, p_method: i % 2 ? 'mobile_money' : 'cash', p_reference: i % 2 ? 'SAMPLE' + i : null });
  await visits(12, 1);
  // Two weeks of naps and lunches. Esther (5th) has slept far less than usual for two days.
  await pg.query(`insert into daily_entries(centre_id,child_id,day,kind,at,ended_at,details,recorded_by)
    select a.centre_id, a.child_id, a.day, x.kind, (a.day + x.at) at time zone 'Africa/Kampala', case when x.kind = 'nap' then (a.day + x.at) at time zone 'Africa/Kampala' + make_interval(mins => case when a.child_id = $1 and a.day > $2::date - 3 then 25 else 70 + (extract(day from a.day)::int * 7 + ascii(c.first_name)) % 50 end) end,
      case when x.kind = 'meal' then jsonb_build_object('meal', x.meal, 'ate', (array['all','most','all','some','most'])[1 + (extract(day from a.day)::int + ascii(c.first_name) + length(x.meal)) % 5], 'allergy_checked', true) else '{"quality":"well"}' end, a.signed_in_by
    from attendance a join children c on c.id = a.child_id cross join (values ('nap', null, time '09:30'), ('meal', 'breakfast', time '08:15'), ('meal', 'lunch', time '11:00')) x(kind, meal, at)
    where a.centre_id = $3 and a.day < $2::date and a.day > $2::date - 14`, [kids[4].id, day, A]);

  // Premium services, with invented prices.
  const offer = {};
  for (const [key, name, kind, description, price, unit, places, notice_days] of [
    ['evening', 'Evening care', 'care', 'Your child stays until 20:00, with supper and a quiet hour.', 25000, 'evening', 8, 1],
    ['saturday', 'Saturday club', 'care', 'Outdoor play and cooking, 09:00 to 13:00.', 40000, 'Saturday', 12, 3],
    ['bus', 'Door-to-door ride', 'transport', 'A known driver and a carer bring your child home.', 15000, 'trip', 6, 1],
    ['swim', 'Swimming lesson', 'learning', 'A 40-minute lesson in a group of four.', 30000, 'lesson', 4, 2],
    ['music', 'Music hour', 'learning', 'Drums, song and movement with a visiting teacher.', 20000, 'lesson', 10, 2],
    ['meal', 'Personal meal plan', 'food', 'The kitchen cooks to your child\'s own plan for the day.', 12000, 'day', null, 1],
    ['party', 'Birthday at Pikadon', 'celebration', 'Cake, decorations and photos with the whole room.', 180000, 'party', 1, 7],
    ['book', 'Printed keepsake book', 'keepsake', 'The year in photos and milestones, bound and delivered.', 95000, 'book', null, 14]])
    offer[key] = (await add('services', { centre_id: A, name, kind, description, price, unit, places, notice_days })).id;
  const order = (u, c, key, n, note) => say(u, 'parent_order', { p_child: c.id, p_service: offer[key], p_day: plus(n), p_note: note });
  await order('joy@demo.test', kids[0], 'evening', 1);
  const { rows: [first] } = await pg.query('select id from service_bookings');
  await say('mgr', 'decide_booking', { p_id: first.id, p_approve: true, p_reply: 'Supper is at 18:00.' });
  await order('joy@demo.test', kids[0], 'book', 21, 'Please use the photos from this year.');
  await order('sarah@demo.test', kids[5], 'party', 10, 'He turns three. No milk in the cake, please.');
  for (const [n, text] of [[2, 'Amara clapped along to every song this morning.'], [5, 'Amara pulled herself up on the low shelf and looked very proud.'], [9, 'First time tasting mango. She asked for more with both hands.']])
    await pg.query('insert into daily_updates(centre_id,child_id,day,moment,sent_by) values ($1,$2,$3,$4,$5)', [A, kids[0].id, plus(-n), text, teacher]);
  await say('staff', 'record_milestone', { p_child: kids[0].id, p_area: 'gross_motor', p_skill: 'Pulls up to stand', p_status: 'achieved', p_evidence: 'Held the low shelf and stood for ten seconds.' });

  // Progress: checks over the last months, goals, one report, and reminders. Imani and Jonah are due for a check.
  await say('mgr', 'add_standard_skills', { p_centre: A });
  for (const [i, c] of kids.entries()) {
    if (i === 8) continue;
    const { skills } = await say('staff', 'child_progress', { p_child: c.id });
    for (const [n, ago] of [[0, 110], [1, 75], [2, 40], [3, 9]]) {
      const marks = Object.fromEntries(skills.filter((_, k) => k % 4 === n && (k + i) % 5 !== 0).map((s, k) => [s.id, n === 3 && k % 2 ? 'emerging' : 'achieved']));
      if (i === 9 && n) continue;
      await say('staff', 'record_check', { p_child: c.id, p_marks: marks });
      await pg.query("update milestones set observed_on = $1, evidence = 'Seen during play in the room.' where child_id = $2 and skill_id is not null and observed_on = $3", [plus(-ago), c.id, day]);
    }
  }
  const goal = (c, area, title, n, tip) => say('staff', 'set_goal', { p_child: c.id, p_area: area, p_title: title, p_target: plus(n), p_home_tip: tip });
  await goal(kids[0], 'gross_motor', 'Walks along the sofa holding on', 28, 'Put a favourite toy just out of reach along the sofa.');
  await goal(kids[5], 'language', 'Tells us about his weekend in two sentences', 35, 'Ask one open question at supper, and wait for the answer.');
  await goal(kids[2], 'social', 'Takes turns with one friend', 21, null);
  await say('staff', 'send_report', { p_child: kids[0].id, p_title: 'Progress report, this term', p_strengths: 'Amara is curious and cheerful. She pulls up on low furniture and loves any song with clapping.', p_next_steps: 'We will help her move along furniture and try more sounds.', p_home_tip: 'Sing the same short song every evening and pause so she can join in.' });
  await say('mgr', 'send_reminder', { p_centre: A, p_title: 'Trip to the farm', p_body: 'Please send a hat, a water bottle and closed shoes. We leave at 09:00.', p_due: plus(4) });
  await say('staff', 'send_reminder', { p_centre: A, p_title: 'Spare clothes are finished', p_body: 'Please send two sets for Femi.', p_due: plus(3), p_child: kids[5].id });
  await pg.query("update children set immunisation_seen = true where centre_id = $1 and first_name not in ('Femi', 'Gloria')", [A]);

  // Earlier months of money, so the charts have a story: paid invoices and the usual spending.
  const { rows: fams } = await pg.query('select id, name from families where centre_id = $1 order by name', [A]);
  for (let back = 5; back >= 1; back--) {
    const start = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 - back, 1)).toISOString().slice(0, 10), on = (d) => start.slice(0, 8) + d, tag = start.slice(0, 7).replace('-', '');
    for (const [i, f] of fams.slice(0, 11 - back).entries()) {
      const total = 560000 + ((i * 37 + back * 53) % 9) * 20000;
      await pg.query(`insert into invoices(number,centre_id,family_id,bill_to,issued_on,due_on,period_from,period_to,lines,total,issued_by,created_at) values ($1,$2,$3,$4,$5::text::date,$6,$5::text::date,$7,$8,$9,$10,$5::text::timestamptz)`, [`INV-MAIN-${tag}-${String(i + 1).padStart(3, '0')}`, A, f.id, f.name, on('01'), on('08'), on('28'), JSON.stringify([{ child: f.name.split(' ')[1], label: 'Monthly care', days: null, hours: null, amount: total }]), total, manager]);
      await pg.query(`insert into payments(receipt,centre_id,family_id,amount,method,reference,received_on,received_by,created_at,banked_at,banked_by,bank_reference) select $1,$2,$3,$4,'mobile_money',$5,$6::text::date,$7,$6::text::timestamptz,$6::text::timestamptz,m.id,'SAMPLE' from members m where m.role = 'owner'`, [`RCT-MAIN-${tag}-${String(i + 1).padStart(3, '0')}`, A, f.id, total, `SAMPLE-${tag}-${i}`, on('0' + (3 + (i % 5))), manager]);
    }
    for (const [cat, what, amount, d] of [['salaries', 'Staff pay', 1900000 + back * 30000, '28'], ['rent', 'Rent', 900000, '02'], ['food', 'Market and milk', 480000 + ((back * 41) % 7) * 25000, '15']]) await say('owner', 'record_spending', { p_centre: A, p_category: cat, p_description: what, p_amount: amount, p_paid_on: on(d), p_receipt: `SAMPLE-${tag}-${cat}` });
  }
  await say('owner', 'record_spending', { p_centre: A, p_category: 'rent', p_description: 'Rent', p_amount: 900000, p_paid_on: day.slice(0, 8) + '01', p_receipt: 'SAMPLE-RENT' });
  await say('owner', 'record_spending', { p_centre: A, p_category: 'food', p_description: 'Market and milk', p_amount: 510000, p_paid_on: day.slice(0, 8) + '01', p_receipt: 'SAMPLE-FOOD' });
  const soon = await rpc('mgr', 'issue_invoices', { p_centre: A, p_cycle: 'monthly', p_up_to: back(1), p_family: kids[0].family_id || (await one('select family_id from children where id = $1', [kids[0].id])).family_id });
  for (const i of soon) await pg.query('update invoices set due_on = $1 where id = $2', [plus(2), i.id]);
  await add('children', { centre_id: A, first_name: 'Kato', last_name: 'Enquiry', date_of_birth: '2024-06-14', source: 'Referral' });
  await add('children', { centre_id: A, first_name: 'Lena', last_name: 'Waiting', date_of_birth: '2025-06-14', status: 'waitlist' });
}
