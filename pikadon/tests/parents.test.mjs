import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './world.mjs';

let w, a, b, plain;
const J = (o) => JSON.stringify(o);
before(async () => {
  w = await world();
  await w.user('mum', 'Mum@Home.test'); await w.user('dad'); await w.user('other'); await w.user('aunt');
  const mum = { email: 'mum@home.TEST', app_access: true, sees_fees: true };
  a = await w.child('Ada', { photo_consent: true }, mum);
  b = await w.child('Bo', { photo_consent: true }, { email: 'other@x.test', app_access: true });
  plain = await w.child('Cy', {}, { email: 'aunt@x.test' });
  a.dad = await w.insert('mgr', 'child_contacts', { child_id: a.id, full_name: 'Dad Ada', relationship: 'Father', phone: '07', email: 'dad@x.test', is_guardian: true, app_access: true });
  await w.rpc('s1', 'sign_in', { p_child: a.id, p_brought_by: 'Mum' });
  await w.rpc('s1', 'sign_in', { p_child: b.id, p_brought_by: 'Mum' });
});

test('a parent sees only their own child, by confirmed email', async () => {
  const h = await w.rpc('mum', 'parent_home');
  assert.deepEqual(h.children.map((c) => c.name), ['Ada T']);
  assert.equal(h.children[0].fees, true);
  for (const f of ['parent_day', 'parent_photos', 'parent_messages', 'parent_milestones', 'parent_money', 'parent_send'])
    await assert.rejects(w.rpc('mum', f, { p_child: b.id, ...(f === 'parent_day' ? { p_day: w.day } : f === 'parent_send' ? { p_body: 'x' } : {}) }), /do not have access/, f);
  assert.deepEqual((await w.rpc('aunt', 'parent_home')).children, [], 'access was never switched on');
  await assert.rejects(w.rpc(null, 'parent_home'), /permission denied/);
  await w.pg.query(`insert into auth.users(email) values ('mum@home.test')`);
  w.u.fake = (await w.one(`select id from auth.users where email_confirmed_at is null`)).id;
  assert.deepEqual((await w.rpc('fake', 'parent_home')).children, [], 'an unconfirmed email opens nothing');
});

test('parents cannot read or change any table', async () => {
  const { rows } = await w.pg.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v')`);
  for (const { relname } of rows) {
    if (['fleet_links', 'reminder_log'].includes(relname)) await assert.rejects(w.select('mum', relname), /permission denied/);   // closed to everyone
    else assert.deepEqual(await w.select('mum', relname), [], relname);
  }
  assert.deepEqual(await w.rpc('mum', 'claim_membership'), []);
  for (const [f, x] of [['sign_out', { p_child: a.id, p_identity_checked: true }], ['send_update', { p_child: a.id, p_moment: 'x' }], ['add_photo', { p_children: [a.id] }], ['enrolment_gaps', { p_child: a.id }], ['record_milestone', { p_child: a.id, p_area: 'social', p_skill: 'x', p_status: 'achieved', p_evidence: 'x' }]])
    await assert.rejects(w.rpc('mum', f, x), /access|Only|manager/, f);
});

test('access needs a guardian with an email, and stops at once when blocked', async () => {
  await assert.rejects(w.insert('mgr', 'child_contacts', { child_id: a.id, full_name: 'X', relationship: 'Y', phone: '1', is_guardian: true, app_access: true }), /Add their email/);
  const k = await w.insert('mgr', 'child_contacts', { child_id: a.id, full_name: 'X', relationship: 'Aunt', phone: '1', email: 'aunt@x.test', is_guardian: false, app_access: true });
  assert.equal(k.app_access, false);
  await w.update('mgr', 'child_contacts', k.id, { is_guardian: true, app_access: true });
  assert.equal((await w.rpc('aunt', 'parent_home')).children.length, 1);
  await w.update('mgr', 'child_contacts', k.id, { collection: 'blocked' });
  assert.equal((await w.rpc('aunt', 'parent_home')).children.length, 0);
});

test('the day shows care, but not health notes or staff notes', async () => {
  const log = (kind, note, details = {}) => w.rpc('s1', 'log_entries', { p_children: [a.id], p_kind: kind, p_note: note, p_details: details });
  await log('activity', 'Painted a sun'); await log('health', 'SECRET rash'); await log('note', 'SECRET staff');
  const d = await w.rpc('mum', 'parent_day', { p_child: a.id, p_day: w.day });
  assert.deepEqual(d.entries.map((e) => e.note), ['Painted a sun']);
  assert.equal(d.visits.length, 1);
  assert.ok(!J(d).includes('SECRET'));
});

test('daily update waits until the parent knows about an incident', async () => {
  const send = () => w.rpc('s1', 'send_update', { p_child: a.id, p_moment: 'She sang.' });
  const i = await w.rpc('s1', 'report_incident', { p_centre: w.A, p_child: a.id, p_occurred_at: new Date().toISOString(), p_type: 'injury', p_severity: 2, p_location: 'Yard', p_description: 'Fell', p_action: 'Plaster' });
  await assert.rejects(send(), /speak to the parent/);
  await w.rpc('mgr', 'incident_parent_informed', { p_id: i.id, p_name: 'Mum' });
  await send();
  assert.equal((await w.rpc('dad', 'parent_day', { p_child: a.id, p_day: w.day })).update.moment, 'She sang.');
  await assert.rejects(w.rpc('s1', 'send_update', { p_child: plain.id, p_moment: 'x' }), /not here today/);
  await assert.rejects(w.rpc('sB', 'send_update', { p_child: a.id, p_moment: 'x' }), /do not have access/);
});

test('photos need consent from every child, and vanish when it is withdrawn', async () => {
  await assert.rejects(w.rpc('s1', 'add_photo', { p_children: [a.id, plain.id] }), /has not agreed to photos/);
  const p = await w.rpc('s1', 'add_photo', { p_children: [a.id, b.id], p_caption: 'Blocks' }), name = p.id + '.jpg';
  for (const who of ['s2', 'mum', 'sB', null]) await assert.rejects(w.file(who, { name, data: 'x' }), /row-level security|permission/, String(who));
  await w.file('s1', { name, data: 'JPEG' });
  assert.equal(await w.file('mum', { name }), 'JPEG');
  for (const who of ['aunt', 'sB', 'owner2', null]) assert.equal(await w.file(who, { name }).catch(() => null), null, String(who));
  assert.equal((await w.rpc('mum', 'parent_photos', { p_child: a.id })).length, 1);
  await w.update('mgr', 'children', b.id, { photo_consent: false });
  assert.deepEqual(await w.rpc('mum', 'parent_photos', { p_child: a.id }), []);
  assert.equal(await w.file('mum', { name }), null);
  await assert.rejects(w.rpc('s2', 'remove_photo', { p_id: p.id }), /Only a manager/);
  assert.equal(await w.file('s2', { name, remove: true }), 0);
  assert.equal(await w.file('s1', { name, remove: true }), 1);
  await w.rpc('s1', 'remove_photo', { p_id: p.id });
});

test('each guardian has a private thread', async () => {
  await w.rpc('mum', 'parent_send', { p_child: a.id, p_body: 'From mum' });
  assert.deepEqual(await w.rpc('dad', 'parent_messages', { p_child: a.id }), []);
  await w.rpc('s1', 'send_message', { p_contact: a.contact.id, p_body: 'Hello' });
  assert.equal((await w.rpc('mum', 'parent_home')).children[0].unread, 1);
  assert.deepEqual((await w.rpc('mum', 'parent_messages', { p_child: a.id })).map((m) => [m.mine, m.body]), [[true, 'From mum'], [false, 'Hello']]);
  assert.equal((await w.rpc('mum', 'parent_home')).children[0].unread, 0);
  await assert.rejects(w.rpc('sB', 'send_message', { p_contact: a.contact.id, p_body: 'x' }), /do not have access/);
  await assert.rejects(w.rpc('s1', 'send_message', { p_contact: plain.contact.id, p_body: 'x' }), /does not have parent access/);
  await assert.rejects(w.rpc('mum', 'parent_send', { p_child: a.id, p_body: ' ' }), /check constraint/);
});

test('milestones reach parents; "not yet" and concerns do not', async () => {
  const rec = (p_status, p_skill) => w.rpc('s1', 'record_milestone', { p_child: a.id, p_area: 'language', p_skill, p_status, p_evidence: 'Seen' });
  await rec('achieved', 'Two words'); await rec('not_yet', 'SECRET');
  const c = await w.rpc('s1', 'raise_concern', { p_child: a.id, p_observation: 'SECRET' });
  assert.deepEqual((await w.rpc('mum', 'parent_milestones', { p_child: a.id })).map((m) => m.skill), ['Two words']);
  assert.equal((await w.select('s2', 'concerns')).length, 0);
  await assert.rejects(w.rpc('s1', 'settle_concern', { p_id: c.id, p_told_on: w.day, p_next_step: 'x' }), /Only a manager/);
  await w.rpc('mgr', 'settle_concern', { p_id: c.id, p_told_on: w.day, p_next_step: 'Watch for a month' });
});

test('invoices only for a guardian allowed to see them', async () => {
  await w.rpc('mgr', 'add_charge', { p_child: a.id, p_kind: 'extra', p_description: 'Bag', p_amount: 5000 });
  await w.rpc('owner', 'set_rate_card', { p_centre: w.A, p_from: w.day, p_card: { hourly_rate: 1, half_day_price: 1, half_day_hours: 5, full_day_price: 1, full_day_hours: 10, monthly_price: 1, round_minutes: 30, late_every_minutes: 15 } });
  await w.rpc('mgr', 'issue_invoices', { p_centre: w.A, p_cycle: 'monthly', p_up_to: w.day });
  const m = await w.rpc('mum', 'parent_money', { p_child: a.id });
  assert.equal(m.balance, 5000); assert.equal(m.invoices.length, 1);
  await assert.rejects(w.rpc('dad', 'parent_money', { p_child: a.id }), /switch on invoices/);
});

test('notices go to parents of that centre only', async () => {
  await assert.rejects(w.rpc('s1', 'send_notice', { p_centre: w.A, p_title: 'x', p_body: 'x' }), /Only a manager/);
  const n = await w.rpc('mgr', 'send_notice', { p_centre: w.A, p_title: 'Closed Friday', p_body: 'Holiday' });
  await w.rpc('mgrB', 'send_notice', { p_centre: w.B, p_title: 'B only', p_body: 'x' });
  assert.deepEqual((await w.rpc('mum', 'parent_home')).notices.map((x) => x.title), ['Closed Friday']);
  await w.rpc('mgr', 'remove_notice', { p_id: n.id });
  assert.deepEqual((await w.rpc('mum', 'parent_home')).notices, []);
});
