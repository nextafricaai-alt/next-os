import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './world.mjs';

let w, D;
const CARD = { hourly_rate: 10000, half_day_price: 30000, half_day_hours: 5, full_day_price: 50000, full_day_hours: 10, monthly_price: 600000, registration_fee: 100000,
  sibling_discount: 10, grace_minutes: 10, round_minutes: 30, late_grace_minutes: 10, late_fee: 5000, late_every_minutes: 15, due_days: 7, pay_to: 'MM 123' };
const kid = async (name, plan, from = '2026-01-01', extra) => { const c = await w.child(name, extra); if (plan) await w.rpc('mgr', 'set_plan', { p_child: c.id, p_plan: plan, p_from: from }); return c; };
const amounts = async (c, day = D) => Object.fromEntries((await w.one(`select coalesce(jsonb_agg(jsonb_build_array(kind, s)), '[]') v from (select kind, sum(amount) s from charges where child_id=$1 and day=$2 group by kind) t`, [c.id, day])).v);

before(async () => {
  w = await world(); D = w.plus(-3);
  await w.rpc('owner', 'set_rate_card', { p_centre: w.A, p_from: '2026-01-01', p_card: CARD });
});

test('hourly care follows the worked example, with grace, rounding and a day cap', async () => {
  const c = await kid('Hana', 'hourly');
  const cases = [['09:02', '10:11', 10000], ['09:00', '09:10', 0], ['09:00', '09:11', 5000], ['09:00', '12:00', 30000], ['08:00', '13:00', 30000], ['08:00', '17:00', 50000]];
  for (const [i, [a, b, want]] of cases.entries()) { const day = w.plus(-40 - i); await w.visit(c, day, a, b); assert.equal((await amounts(c, day)).attendance, want, `${a}-${b}`); }
});

test('two visits in a day count as one day', async () => {
  const c = await kid('Twice', 'half_day');
  await w.visit(c, D, '08:00', '10:00'); await w.visit(c, D, '11:00', '12:00');
  assert.deepEqual(await amounts(c), { attendance: 30000 });
});

test('day plans, extra time and late pickup', async () => {
  const c = await kid('Dora', 'full_day');
  await w.visit(c, D, '07:30', '17:30'); assert.deepEqual(await amounts(c), { attendance: 50000 });
  await w.visit(c, w.plus(-4), '07:30', '17:40'); assert.deepEqual(await amounts(c, w.plus(-4)), { attendance: 50000 });
  await w.visit(c, w.plus(-5), '07:30', '17:46'); assert.deepEqual(await amounts(c, w.plus(-5)), { attendance: 55000, late: 10000 });
  const m = await kid('Mo', 'monthly');
  await w.visit(m, D, '07:30', '17:30'); assert.deepEqual(await amounts(m), { attendance: 0 });
});

test('without a plan there is no charge; setting one prices past days', async () => {
  const c = await kid('Late', null);
  await w.visit(c, D, '08:00', '10:00'); assert.deepEqual(await amounts(c), {});
  await assert.rejects(w.rpc('s1', 'set_plan', { p_child: c.id, p_plan: 'hourly', p_from: D }), /Only a manager/);
  await w.rpc('mgr', 'set_plan', { p_child: c.id, p_plan: 'hourly', p_from: D });
  assert.deepEqual(await amounts(c), { attendance: 20000 });
});

test('invoices: grouped by family, sibling discount, never twice, corrections carry over', async () => {
  const a = await kid('Ann', 'full_day', '2026-01-01', { start_date: '2026-01-02' }), b = await kid('Ben', 'full_day', '2026-01-01', { start_date: '2026-02-02' });
  await w.update('mgr', 'children', b.id, { family_id: a.family_id });
  const v = await w.visit(a, D, '08:00', '17:00'); await w.visit(b, D, '08:00', '17:00');
  const args = { p_centre: w.A, p_cycle: 'monthly', p_up_to: w.day, p_family: a.family_id };
  assert.deepEqual(await w.rpc('mgr', 'issue_invoices', { ...args, p_cycle: 'weekly' }), [], 'weekly leaves day plans alone');
  const [inv] = await w.rpc('mgr', 'issue_invoices', args);
  assert.equal(inv.total, 95000);
  assert.match(inv.number, /^INV-AAA-\d{6}-001$/);
  assert.equal(inv.due_on, w.plus(7));
  assert.deepEqual(inv.lines.map((l) => [l.child, l.amount]), [['Ann T', 50000], ['Ben T', 50000], ['Ben T', -5000]]);
  assert.deepEqual(await w.rpc('mgr', 'issue_invoices', args), []);
  await assert.rejects(w.rpc('mgr', 'set_plan', { p_child: a.id, p_plan: 'hourly', p_from: D }), /already on an invoice/);
  await assert.rejects(w.rpc('owner', 'set_rate_card', { p_centre: w.A, p_from: D, p_card: CARD }), /already on an invoice/);
  // The register is corrected later: the invoice stays, the difference waits as a new line.
  await w.rpc('mgr', 'correct_attendance', { p_id: v, p_in: `${D}T07:00+03`, p_out: `${D}T17:30+03`, p_collected_by: 'Mum', p_reason: 'Late entry' });
  assert.deepEqual((await w.select('mgr', 'charges', [['child_id', 'eq', a.id], ['invoice_id', 'is_null']])).map((c) => c.amount), [5000]);
  // Payments settle the oldest invoice first.
  const [second] = await w.rpc('mgr', 'issue_invoices', args);
  assert.equal(second.total, 5000);
  await w.rpc('mgr', 'record_payment', { p_family: a.family_id, p_amount: 96000, p_method: 'cash' });
  const st = Object.fromEntries((await w.select('mgr', 'invoice_status', [['family_id', 'eq', a.family_id]])).map((i) => [i.number, i.paid]));
  assert.deepEqual(st, { [inv.number]: 95000, [second.number]: 1000 });
  await assert.rejects(w.rpc('mgr', 'void_invoice', { p_id: second.id, p_reason: 'x' }), /Only an owner/);
  await assert.rejects(w.rpc('owner', 'void_invoice', { p_id: second.id, p_reason: 'x' }), /been paid/);
});

test('monthly plans are billed once a month in advance', async () => {
  const c = await kid('Mia', 'monthly');
  const args = { p_centre: w.A, p_cycle: 'monthly', p_up_to: w.day, p_month: w.day, p_family: c.family_id };
  const [i] = await w.rpc('mgr', 'issue_invoices', args);
  assert.equal(i.total, 600000);
  assert.deepEqual(await w.rpc('mgr', 'issue_invoices', args), []);
  await assert.rejects(w.rpc('mgr', 'issue_invoices', { ...args, p_month: '2020-01-01' }), /this month or next/);
  await w.rpc('owner', 'void_invoice', { p_id: i.id, p_reason: 'Wrong family' });
  assert.equal((await w.rpc('mgr', 'issue_invoices', args))[0].total, 600000, 'cancelled charges can be billed again');
});

test('extras, discounts and removals', async () => {
  const c = await kid('Eli', 'hourly');
  await assert.rejects(w.rpc('mgr', 'add_charge', { p_child: c.id, p_kind: 'discount', p_description: 'Kind', p_amount: 5 }), /Only an owner/);
  await assert.rejects(w.rpc('mgr', 'add_charge', { p_child: c.id, p_kind: 'extra', p_description: 'x', p_amount: -5 }), /above zero/);
  const x = await w.rpc('mgr', 'add_charge', { p_child: c.id, p_kind: 'extra', p_description: 'Uniform', p_amount: 20000 });
  const d = await w.rpc('owner', 'add_charge', { p_child: c.id, p_kind: 'discount', p_description: 'Hardship', p_amount: 30000 });
  assert.equal(d.amount, -30000);
  const args = { p_centre: w.A, p_cycle: 'weekly', p_up_to: w.day, p_family: c.family_id };
  assert.deepEqual(await w.rpc('mgr', 'issue_invoices', args), [], 'a credit waits');
  await w.rpc('mgr', 'remove_charge', { p_id: d.id });
  assert.equal((await w.rpc('mgr', 'issue_invoices', args))[0].total, 20000);
  await assert.rejects(w.rpc('mgr', 'remove_charge', { p_id: x.id }), /already on an invoice/);
});

test('payments: receipts, no repeats, two people for banking', async () => {
  const c = await kid('Pia', 'hourly');
  const pay = (x) => w.rpc('mgr', 'record_payment', { p_family: c.family_id, p_amount: 1000, p_method: 'mobile_money', p_reference: 'TX1', ...x });
  await assert.rejects(pay({ p_reference: ' ' }), /transaction number/);
  await assert.rejects(pay({ p_received_on: w.plus(1) }), /future/);
  await assert.rejects(pay({ p_amount: 0 }), /above zero/);
  const p = await pay();
  assert.match(p.receipt, /^RCT-AAA-\d{6}-\d{3}$/);
  await assert.rejects(pay({ p_reference: 'tx1' }), /already recorded/);
  await assert.rejects(w.rpc('mgr', 'confirm_banked', { p_ids: [p.id], p_reference: 'S1' }), /Someone else must confirm/);
  await assert.rejects(w.rpc('mgrB', 'confirm_banked', { p_ids: [p.id], p_reference: 'S1' }), /Only a manager/);
  assert.equal(await w.rpc('mgr2', 'confirm_banked', { p_ids: [p.id], p_reference: 'S1' }), 1);
  await assert.rejects(w.rpc('owner', 'void_payment', { p_id: p.id, p_reason: 'x' }), /banked/);
  const q = await pay({ p_reference: 'TX2' });
  await assert.rejects(w.rpc('mgr', 'void_payment', { p_id: q.id, p_reason: 'x' }), /Only an owner/);
  await w.rpc('owner', 'void_payment', { p_id: q.id, p_reason: 'Typed twice' });
  await pay({ p_reference: 'TX2' });
});

test('reminders only for overdue, unpaid invoices', async () => {
  const c = await kid('Rae', 'hourly');
  await w.visit(c, D, '08:00', '10:00');
  const [i] = await w.rpc('mgr', 'issue_invoices', { p_centre: w.A, p_cycle: 'weekly', p_up_to: w.day, p_family: c.family_id });
  const r = { p_invoice: i.id, p_stage: 1, p_channel: 'sms' };
  await assert.rejects(w.rpc('mgr', 'log_reminder', r), /not overdue/);
  await w.pg.query(`update invoices set due_on = $2 where id = $1`, [i.id, w.plus(-4)]);
  await w.rpc('mgr', 'log_reminder', r);
  await w.rpc('mgr', 'record_payment', { p_family: c.family_id, p_amount: i.total, p_method: 'cash' });
  await assert.rejects(w.rpc('mgr', 'log_reminder', r), /already paid/);
});

test('staff and other centres cannot see or touch money', async () => {
  for (const who of ['s1', 'mgrB', 'owner2']) {
    for (const t of ['families', 'rate_cards', 'invoices', 'invoice_status', 'charges', 'payments', 'reminders', 'child_plans']) assert.deepEqual(await w.select(who, t), [], `${who} ${t}`);
    await assert.rejects(w.rpc(who, 'issue_invoices', { p_centre: w.A, p_cycle: 'monthly', p_up_to: w.day }), /Only a manager/);
  }
  await assert.rejects(w.rpc('mgr', 'set_rate_card', { p_centre: w.A, p_from: w.day, p_card: CARD }), /Only an owner/);
  await assert.rejects(w.rpc('owner2', 'set_rate_card', { p_centre: w.A, p_from: w.day, p_card: CARD }), /Only an owner/);
  await assert.rejects(w.insert('mgr', 'payments', { centre_id: w.A, amount: 1 }), /permission denied/);
  await assert.rejects(w.select(null, 'invoice_status'), /permission denied/);
});
