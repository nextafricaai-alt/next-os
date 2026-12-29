import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Phone, Field, Modal, FormModal, nameOf, dayIn, showDay, addDays, orNull } from '../ui.js';
import { Logo } from '../brand.js';
import { db, selectIn } from '../db.js';
import { MoneyOverview, Statement } from './finance.js';

export const PLANS = { hourly: 'Hourly', half_day: 'Half day', full_day: 'Full day', monthly: 'Monthly unlimited' };
export const METHODS = [['mobile_money', 'Mobile money'], ['cash', 'Cash'], ['bank', 'Bank transfer'], ['card', 'Card']];
const methodText = (m) => METHODS.find(([k]) => k === m)[1];
export const cash = (centre, n) => `${n < 0 ? '-' : ''}${centre.currency} ${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
const daysLate = (i, today) => Math.round((Date.parse(today) - Date.parse(i.due_on)) / 864e5);
// The reminder ladder: friendly at 3 days, direct at 10, a call at 21.
const stageAt = (d) => (d >= 21 ? 3 : d >= 10 ? 2 : d >= 3 ? 1 : 0);
export const STAGES = { 1: 'Friendly reminder', 2: 'Second reminder', 3: 'Manager call' };
export const waNumber = (centre, phone) => { const d = String(phone || '').replace(/\D/g, ''); return d.startsWith('0') ? centre.phone_prefix + d.slice(1) : d; };

export async function loadMoney(centre) {
  const at = [['centre_id', 'eq', centre.id]], today = dayIn(centre.timezone);
  const [families, children, invoices, payments, open, reminders, cards] = await Promise.all([
    db.select('families', { filters: at, order: 'name' }), db.select('children', { filters: at, order: 'first_name' }), db.select('invoice_status', { filters: at, order: 'created_at', desc: true }),
    db.select('payments', { filters: at, order: 'created_at', desc: true }), db.select('charges', { filters: [...at, ['invoice_id', 'is_null']], order: 'day' }),
    db.select('reminders', { filters: at, order: 'sent_at' }), db.select('rate_cards', { filters: at, order: 'effective_from', desc: true })]);
  const plans = await selectIn('child_plans', 'child_id', children.map((c) => c.id), { order: 'from_day' });
  const list = families.map((f) => {
    const inv = invoices.filter((i) => i.family_id === f.id), paid = payments.filter((p) => p.family_id === f.id && !p.voided_at), kids = children.filter((c) => c.family_id === f.id);
    const unpaid = inv.filter((i) => i.paid < i.total), oldest = [...unpaid].reverse().find((i) => i.due_on < today);
    const late = oldest ? daysLate(oldest, today) : 0, stage = stageAt(late);
    return { ...f, kids, invoices: inv, balance: sum(inv, (i) => i.total) - sum(paid, (p) => p.amount), overdue: sum(unpaid.filter((i) => i.due_on < today), (i) => i.total - i.paid), oldest, late, stage,
      last: reminders.filter((r) => r.family_id === f.id).pop(), remind: stage > 0 && !reminders.some((r) => r.invoice_id === oldest.id && r.stage >= stage) };
  });
  return { today, families: list, children, invoices, payments, open: open.filter((c) => c.amount !== 0), card: cards.find((c) => c.effective_from <= today),
    noPlan: children.filter((c) => c.status === 'enrolled' && !plans.some((p) => p.child_id === c.id && p.from_day <= today)) };
}

export function Money() {
  const { centre, isManager, me, toast, memberName } = useApp();
  const [tab, setTab] = useState('summary');
  const [modal, setModal] = useState(null);
  const [picked, setPicked] = useState({});
  const data = useLoad(() => (isManager ? loadMoney(centre) : null), [centre.id]);
  if (!isManager) return html`<${Page} title="Money"><${Notice}>Only managers can see money.<//><//>`;
  const m = (n) => cash(centre, n), close = () => { setModal(null); setPicked({}); data.reload(); };
  const done = (fn, said) => async (v) => { await fn(v); return said; };
  return html`<${Loaded} of=${data}>${({ today, families, children, invoices, payments, open, card, noPlan }) => {
    const fam = (id) => families.find((f) => f.id === id), live = payments.filter((p) => !p.voided_at), month = today.slice(0, 7);
    const toBank = live.filter((p) => !p.banked_at), chosen = toBank.filter((p) => picked[p.id]);
    const owing = families.filter((f) => f.balance !== 0 || f.kids.some((c) => c.status === 'enrolled')).sort((a, b) => b.overdue - a.overdue || b.balance - a.balance);
    return html`<${Page} title="Money" actions=${html`<button onClick=${() => setModal({ type: 'issue' })} disabled=${!card}>Issue invoices</button><button class="primary" onClick=${() => setModal({ type: 'pay' })}>Record payment</button>`}>
      ${!card && html`<${Notice} tone="warn"><b>No prices yet.</b> Nothing is charged until an owner sets them. <a href="#/settings/prices">Open prices</a><//>`}
      ${card && noPlan.length > 0 && html`<${Notice} tone="warn"><b>No fee plan, so not being charged:</b> ${noPlan.map((c, i) => html`${i ? ', ' : ''}<a href=${`#/children/${c.id}/fees`}>${nameOf(c)}</a>`)}<//>`}
      <div class="stats four"><div><b>${m(sum(live.filter((p) => p.received_on.startsWith(month)), (p) => p.amount))}</b><span>Received this month</span></div><div><b>${m(sum(families, (f) => f.overdue))}</b><span>Overdue</span></div>
        <div><b>${m(sum(open, (c) => c.amount))}</b><span>Not invoiced yet</span></div><div><b>${m(sum(toBank, (p) => p.amount))}</b><span>Not confirmed at the bank</span></div></div>
      <${Tabs} label="Money" value=${tab} onChange=${setTab} items=${[['summary', 'Overview'], ['families', 'Families'], ['remind', 'Reminders', families.filter((f) => f.remind).length], ['invoices', 'Invoices'], ['payments', 'Payments'], ['open', 'Not invoiced', open.length]]} />
      ${tab === 'summary' ? html`<${MoneyOverview} today=${today} families=${families} invoices=${invoices} onRemind=${() => setTab('remind')} />` : html`<${Panel} flush>${tab === 'families' ? owing.length ? html`<table class="cards"><thead><tr><th>Family</th><th>Children</th><th class="num">Balance</th><th>Status</th><th></th></tr></thead><tbody>${owing.map((f) => html`<tr key=${f.id}>
          <td><span class="name">${f.name}</span><small><${Phone} n=${f.phone} /></small></td><td>${f.kids.map((c, i) => html`${i ? ', ' : ''}<a href=${`#/children/${c.id}/fees`}>${nameOf(c)}</a>`)}</td><td class="num" data-l="Balance">${m(f.balance)}</td>
          <td>${f.overdue > 0 ? html`<${Badge} tone="bad">${m(f.overdue)} overdue, ${f.late} days<//>` : f.balance > 0 ? html`<${Badge} tone="info">Not due yet<//>` : f.balance < 0 ? html`<${Badge} tone="good">In credit<//>` : html`<${Badge} tone="good">Paid up<//>`}</td>
          <td class="right"><div class="actions"><button onClick=${() => setModal({ type: 'statement', f })}>Statement</button><button onClick=${() => setModal({ type: 'pay', f })}>Record payment</button></div></td></tr>`)}</tbody></table>` : html`<${Empty}>No families yet. They are added when a child is enrolled.<//>`
        : tab === 'remind' ? families.some((f) => f.stage) ? html`<table class="cards"><thead><tr><th>Family</th><th class="num">Overdue</th><th>Next step</th><th>Last reminder</th><th></th></tr></thead><tbody>${families.filter((f) => f.stage).sort((a, b) => b.late - a.late).map((f) => html`<tr key=${f.id}>
          <td><span class="name">${f.name}</span><small><${Phone} n=${f.phone} /></small></td><td class="num" data-l="Overdue">${m(f.overdue)}<small>${f.late} days</small></td><td>${f.remind ? html`<${Badge} tone=${f.stage === 3 ? 'bad' : 'warn'}>${STAGES[f.stage]}<//>` : 'Done for now'}</td>
          <td data-l="Last reminder">${f.last ? html`${STAGES[f.last.stage]}<small>${showDay(dayIn(centre.timezone, f.last.sent_at))} by ${memberName(f.last.sent_by)}${f.last.note ? `. ${f.last.note}` : ''}</small>` : 'None'}</td><td class="right"><button class=${f.remind ? 'primary' : ''} onClick=${() => setModal({ type: 'remind', f })}>${f.stage === 3 ? 'Record call' : 'Send reminder'}</button></td></tr>`)}</tbody></table>` : html`<${Empty}>Nobody is 3 or more days overdue.<//>`
        : tab === 'invoices' ? invoices.length ? html`<table class="cards"><thead><tr><th>Invoice</th><th>Family</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>${invoices.map((i) => html`<tr key=${i.id}><td><span class="name">${i.number}</span><small>${showDay(i.issued_on)}, due ${showDay(i.due_on)}</small></td><td>${fam(i.family_id)?.name}</td><td class="num" data-l="Total">${m(i.total)}</td>
          <td><${PayState} i=${i} today=${today} m=${m} /></td><td class="right"><button onClick=${() => setModal({ type: 'invoice', i })}>Open</button></td></tr>`)}</tbody></table>` : html`<${Empty}>No invoices yet.<//>`
        : tab === 'payments' ? payments.length ? html`${toBank.length > 0 && html`<p class="pad muted">Tick money that has reached the bank, then confirm. The person who received it cannot confirm it.</p>`}<table class="cards"><thead><tr><th></th><th>Receipt</th><th>Family</th><th class="num">Amount</th><th>How</th><th>Bank</th><th></th></tr></thead><tbody>${payments.map((p) => html`<tr key=${p.id}>
          <td class="tick">${!p.voided_at && !p.banked_at && p.received_by !== me.id && html`<input type="checkbox" aria-label=${'Choose ' + p.receipt} checked=${!!picked[p.id]} onChange=${(e) => setPicked({ ...picked, [p.id]: e.target.checked })} />`}</td>
          <td><span class="name">${p.receipt}</span><small>${showDay(p.received_on)}, ${memberName(p.received_by)}</small></td><td>${fam(p.family_id)?.name}</td><td class="num" data-l="Amount">${m(p.amount)}</td><td>${methodText(p.method)}<small>${p.reference}</small></td>
          <td>${p.voided_at ? html`<${Badge}>Cancelled<//><small>${p.void_reason}</small>` : p.banked_at ? html`<${Badge} tone="good">Confirmed<//><small>${memberName(p.banked_by)}, ${p.bank_reference}</small>` : html`<${Badge} tone="warn">Not confirmed<//>`}</td>
          <td class="right"><div class="actions"><button onClick=${() => setModal({ type: 'receipt', p })}>Receipt</button>${me.role === 'owner' && !p.voided_at && !p.banked_at && html`<button onClick=${() => setModal({ type: 'voidpay', p })}>Cancel</button>`}</div></td></tr>`)}</tbody></table>
          ${chosen.length > 0 && html`<p class="pad"><button class="primary" onClick=${() => setModal({ type: 'bank' })}>Confirm ${m(sum(chosen, (p) => p.amount))} reached the bank</button></p>`}` : html`<${Empty}>No payments yet.<//>`
        : open.length ? html`<${Charges} rows=${open} children=${children} m=${m} onRemove=${async (c) => { if (!confirm(`Remove "${c.description}"?`)) return; try { await db.rpc('remove_charge', { p_id: c.id }); toast('Removed.'); data.reload(); } catch (e) { toast(e.message); } }} />` : html`<${Empty}>Everything recorded has been invoiced.<//>`}<//>`}

      ${modal?.type === 'pay' && html`<${FormModal} title="Record payment" submit="Record payment" onClose=${close} onSubmit=${async (v) => { const p = await db.rpc('record_payment', { p_family: v.family, p_amount: Number(v.amount), p_method: v.method, p_reference: orNull(v.ref), p_received_on: v.day, p_note: orNull(v.note) }); return `Recorded. Receipt ${p.receipt}.`; }}>
        <div class="form"><${Field} label="Family" name="family" type="select" required wide value=${modal.f?.id} options=${[['', 'Choose a family'], ...families.map((f) => [f.id, `${f.name} (${f.kids.map(nameOf).join(', ') || 'no children'}), owes ${m(f.balance)}`])]} />
        <${Field} label=${`Amount (${centre.currency})`} name="amount" type="number" min="1" step="1" required value=${modal.f && modal.f.balance > 0 ? modal.f.balance : ''} /><${Field} label="Date received" name="day" type="date" max=${today} value=${today} required />
        <${Field} label="How they paid" name="method" type="select" options=${METHODS} /><${Field} label="Transaction number" name="ref" hint="Needed for everything except cash." /><${Field} label="Note" name="note" wide /></div><//>`}
      ${modal?.type === 'issue' && html`<${IssueForm} today=${today} onClose=${close} />`}
      ${modal?.type === 'bank' && html`<${FormModal} title="Confirm at the bank" submit="Confirm" onClose=${close} onSubmit=${done((v) => db.rpc('confirm_banked', { p_ids: chosen.map((p) => p.id), p_reference: v.ref }), 'Confirmed.')}><p>${chosen.length} payment${chosen.length > 1 ? 's' : ''}, ${m(sum(chosen, (p) => p.amount))}. Check the slip or statement first.</p><${Field} label="Bank slip or statement reference" name="ref" required /><//>`}
      ${modal?.type === 'voidpay' && html`<${FormModal} title=${'Cancel ' + modal.p.receipt} submit="Cancel this payment" danger onClose=${close} onSubmit=${done((v) => db.rpc('void_payment', { p_id: modal.p.id, p_reason: v.why }), 'Cancelled.')}><${Field} label="Reason" name="why" required /><//>`}
      ${modal?.type === 'voidinv' && html`<${FormModal} title=${'Cancel ' + modal.i.number} submit="Cancel this invoice" danger onClose=${close} onSubmit=${done((v) => db.rpc('void_invoice', { p_id: modal.i.id, p_reason: v.why }), 'Cancelled. Its charges can be invoiced again.')}><${Field} label="Reason" name="why" required /><//>`}
      ${modal?.type === 'invoice' && html`<${InvoicePaper} i=${modal.i} centre=${centre} onClose=${close} extra=${me.role === 'owner' && !modal.i.paid && html`<button onClick=${() => setModal({ type: 'voidinv', i: modal.i })}>Cancel invoice</button>`} />`}
      ${modal?.type === 'receipt' && html`<${ReceiptPaper} p=${modal.p} name=${fam(modal.p.family_id)?.name} balance=${fam(modal.p.family_id)?.balance} by=${memberName(modal.p.received_by)} centre=${centre} onClose=${close} />`}
      ${modal?.type === 'statement' && html`<${Statement} name=${modal.f.name} invoices=${modal.f.invoices} payments=${live.filter((p) => p.family_id === modal.f.id)} centre=${centre} today=${today} onClose=${close} />`}
      ${modal?.type === 'remind' && html`<${Remind} f=${modal.f} onClose=${close} />`}<//>`;
  }}<//>`;
}

export const PayState = ({ i, today, m }) => i.paid >= i.total ? html`<${Badge} tone="good">Paid<//>` : html`${i.due_on < today ? html`<${Badge} tone="bad">${daysLate(i, today)} days overdue<//>` : html`<${Badge} tone="info">Due ${showDay(i.due_on, { day: 'numeric', month: 'short' })}<//>`}${i.paid > 0 && html`<small>${m(i.paid)} paid</small>`}`;

const hours = (min) => `${+(min / 60).toFixed(2)} h`;
const Charges = ({ rows, children, m, onRemove }) => html`<table class="cards"><thead><tr><th>Day</th>${children && html`<th>Child</th>`}<th>What</th><th>Time</th><th class="num">Amount</th><th></th></tr></thead><tbody>${rows.map((c) => html`<tr key=${c.id}><td class="nowrap">${showDay(c.day)}</td>${children && html`<td>${nameOf(children.find((x) => x.id === c.child_id))}</td>`}
  <td>${c.description}</td><td>${c.minutes != null ? html`${hours(c.minutes)} here${c.billable_minutes ? html`<small>${hours(c.billable_minutes)} ${c.plan === 'hourly' ? 'charged' : 'extra'}</small>` : ''}` : ''}</td><td class="num" data-l="Amount">${m(c.amount)}</td>
  <td class="right">${c.invoice_id ? html`<span class="muted">Invoiced</span>` : !['attendance', 'late'].includes(c.kind) && html`<button onClick=${() => onRemove(c)}>Remove</button>`}</td></tr>`)}</tbody></table>`;

function IssueForm({ today, onClose }) {
  const { centre } = useApp();
  const [cycle, setCycle] = useState('weekly');
  const next = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 1)).toISOString().slice(0, 10), name = (d) => showDay(d, { month: 'long', year: 'numeric' });
  return html`<${FormModal} title="Issue invoices" submit="Issue invoices" onClose=${onClose} onSubmit=${async (v) => {
      const made = await db.rpc('issue_invoices', { p_centre: centre.id, p_cycle: v.cycle, p_up_to: v.upto, p_month: v.month || null });
      return made.length ? `${made.length} invoice${made.length > 1 ? 's' : ''} issued.` : 'Nothing to invoice.';
    }}><fieldset><legend>Which run?</legend><div class="choices stackc">${[['weekly', 'Weekly: hourly children only'], ['monthly', 'Monthly: everyone, and everything not invoiced yet']].map(([k, t]) => html`<label key=${k}><input type="radio" name="cycle" value=${k} checked=${cycle === k} onChange=${() => setCycle(k)} />${t}</label>`)}</div></fieldset>
    <${Field} label="Include days up to" name="upto" type="date" max=${today} value=${today} required />
    ${cycle === 'monthly' && html`<${Field} label="Also bill monthly plans, in advance, for" name="month" type="select" options=${[['', 'No month'], [today.slice(0, 8) + '01', name(today)], [next, name(next)]]} hint="A month is never billed twice for the same child." />`}
    <p class="muted">Each family gets one invoice. Sibling discount is taken off automatically.</p><//>`;
}

export const Paper = ({ title, centre, onClose, children, extra }) => html`<${Modal} title=${title} onClose=${onClose}><div class="modal-body paper"><${Logo} slim /><div><h2>${centre.name}</h2><p class="muted">${[centre.address, centre.phone].filter(Boolean).join('. ')}</p></div>${children}</div>
  <div class="modal-foot">${extra}<button onClick=${onClose}>Close</button><button class="primary" onClick=${() => print()}>Print or save as PDF</button></div><//>`;
export const InvoicePaper = ({ i, centre, onClose, extra }) => { const m = (n) => cash(centre, n); return html`<${Paper} title=${'Invoice ' + i.number} centre=${centre} onClose=${onClose} extra=${extra}>
  <dl class="facts"><dt>Invoice</dt><dd>${i.number}</dd><dt>Bill to</dt><dd>${i.bill_to}</dd><dt>Issued</dt><dd>${showDay(i.issued_on)}</dd><dt>Due</dt><dd><b>${showDay(i.due_on)}</b></dd><dt>Period</dt><dd>${showDay(i.period_from)} to ${showDay(i.period_to)}</dd></dl>
  <table><thead><tr><th>Description</th><th class="num">Amount</th></tr></thead><tbody>${i.lines.map((l) => html`<tr><td>${l.child}: ${l.label}<small>${[l.days && `${l.days} day${l.days > 1 ? 's' : ''}`, l.hours && `${l.hours} hours`].filter(Boolean).join(', ')}</small></td><td class="num">${m(l.amount)}</td></tr>`)}
    <tr><td><b>Total</b></td><td class="num"><b>${m(i.total)}</b></td></tr><tr><td>Paid</td><td class="num">${m(i.paid)}</td></tr><tr><td><b>Left to pay on this invoice</b></td><td class="num"><b>${m(i.total - i.paid)}</b></td></tr></tbody></table>${i.pay_to && html`<p class="pre"><b>How to pay</b><br />${i.pay_to}</p>`}<//>`; };
export const ReceiptPaper = ({ p, name, balance, by, centre, onClose }) => html`<${Paper} title=${'Receipt ' + p.receipt} centre=${centre} onClose=${onClose}>${p.voided_at && html`<${Notice} tone="bad">This payment was cancelled.<//>`}
  <dl class="facts"><dt>Receipt</dt><dd>${p.receipt}</dd><dt>Date</dt><dd>${showDay(p.received_on)}</dd><dt>Received from</dt><dd>${name}</dd><dt>Amount</dt><dd><b>${cash(centre, p.amount)}</b></dd><dt>How</dt><dd>${methodText(p.method)}${p.reference ? `, ${p.reference}` : ''}</dd>${by && html`<dt>Received by</dt><dd>${by}</dd>`}<dt>Balance today</dt><dd>${cash(centre, balance)}</dd></dl><p>Thank you.</p><//>`;

function Remind({ f, onClose }) {
  const { centre, me } = useApp();
  const m = (n) => cash(centre, n), i = f.oldest, stage = f.stage;
  const text = stage === 1 ? `Hello ${f.name}, a friendly reminder from ${centre.name}: ${m(f.overdue)} is now overdue (invoice ${i.number}).${i.pay_to ? ` You can pay by: ${i.pay_to}.` : ''} If you have already paid, thank you, and please send us the reference.`
    : `Hello ${f.name}, ${m(f.overdue)} is still unpaid at ${centre.name} (invoice ${i.number}, ${f.late} days overdue).${i.pay_to ? ` You can pay by: ${i.pay_to}.` : ''} If things are hard right now, please talk to us and we will work out a plan together. ${me.full_name}${centre.phone ? `, ${centre.phone}` : ''}`;
  const [msg, setMsg] = useState(text);
  const to = waNumber(centre, f.phone);
  return html`<${FormModal} title=${`${STAGES[stage]}: ${f.name}`} submit=${stage === 3 ? 'Save call' : 'Mark as sent'} onClose=${onClose} onSubmit=${async (v) => { await db.rpc('log_reminder', { p_invoice: i.id, p_stage: stage, p_channel: stage === 3 ? 'call' : v.channel, p_note: orNull(v.note) }); return 'Saved.'; }}>
    ${stage === 3 ? html`<p>${m(f.overdue)} is ${f.late} days overdue. Call <${Phone} n=${f.phone} /> and agree a payment plan.</p><${Field} label="What was agreed" name="note" type="area" required />`
      : html`<div class="field"><label for="msg">Message</label><textarea id="msg" rows="6" value=${msg} onInput=${(e) => setMsg(e.target.value)}></textarea></div>
        <p>${to ? html`<a class="button" target="_blank" rel="noopener noreferrer" href=${`https://wa.me/${to}?text=${encodeURIComponent(msg)}`}>Open in WhatsApp</a> <a class="button" href=${`sms:+${to}?body=${encodeURIComponent(msg)}`}>Open in SMS</a>` : 'This family has no phone number.'}</p>
        <p class="muted">Pikadon opens the message. You press send, then mark it as sent here.</p><${Field} label="Sent by" name="channel" type="select" options=${[['whatsapp', 'WhatsApp'], ['sms', 'SMS']]} />`}<//>`;
}

// The Fees section of a child's file.
export function ChildFees({ child, its }) {
  const { me, toast } = useApp();
  const [modal, setModal] = useState(null);
  const today = dayIn(its.timezone), m = (n) => cash(its, n);
  const data = useLoad(async () => {
    const mine = [['child_id', 'eq', child.id]];
    const [plans, charges, families] = await Promise.all([db.select('child_plans', { filters: mine, order: 'from_day', desc: true }), db.select('charges', { filters: [...mine, ['day', 'gte', addDays(today, -60)]], order: 'day', desc: true }), db.select('families', { filters: [['centre_id', 'eq', child.centre_id]], order: 'name' })]);
    return { plans, charges, families };
  }, [child.id, child.family_id]);
  const close = () => { setModal(null); data.reload(); };
  return html`<${Loaded} of=${data}>${({ plans, charges, families }) => { const now = plans.find((p) => p.from_day <= today), fam = families.find((f) => f.id === child.family_id); return html`
    <${Panel} title="Plan and billing" actions=${html`<button onClick=${() => setModal('family')}>Change who pays</button><button class="primary" onClick=${() => setModal('plan')}>Set plan</button>`}><dl class="facts"><dt>Plan now</dt><dd>${now ? `${PLANS[now.plan]}, since ${showDay(now.from_day)}` : html`<${Badge} tone="warn">No plan, so not charged<//>`}</dd>
      ${plans.filter((p) => p.from_day > today).map((p) => html`<dt>Next plan</dt><dd>${PLANS[p.plan]} from ${showDay(p.from_day)}</dd>`)}<dt>Billed to</dt><dd>${fam ? html`${fam.name}${fam.phone ? html`, <${Phone} n=${fam.phone} />` : ''}` : 'Set when the child is enrolled'}</dd></dl><//>
    <${Panel} title="Charges in the last 60 days" flush actions=${html`<button onClick=${() => setModal('charge')}>Add charge</button>`}>${charges.length ? html`<${Charges} rows=${charges} m=${m} onRemove=${async (c) => { if (!confirm(`Remove "${c.description}"?`)) return; try { await db.rpc('remove_charge', { p_id: c.id }); toast('Removed.'); data.reload(); } catch (e) { toast(e.message); } }} />` : html`<${Empty}>No charges.<//>`}<//>
    ${modal === 'plan' && html`<${FormModal} title="Set fee plan" onClose=${close} onSubmit=${async (v) => { await db.rpc('set_plan', { p_child: child.id, p_plan: v.plan, p_from: v.from }); return 'Plan saved.'; }}><${Field} label="Plan" name="plan" type="select" value=${now?.plan} options=${Object.entries(PLANS)} /><${Field} label="From" name="from" type="date" value=${today} required hint="Days from this date that are not invoiced yet are worked out again." /><//>`}
    ${modal === 'charge' && html`<${FormModal} title="Add charge" submit="Add" onClose=${close} onSubmit=${async (v) => { await db.rpc('add_charge', { p_child: child.id, p_kind: v.kind, p_description: v.what, p_amount: Number(v.amount) }); return 'Added. It goes on the next invoice.'; }}><${Field} label="Type" name="kind" type="select" options=${[['extra', 'Extra (meals, uniform, trip)'], ['registration', 'Registration fee'], ...(me.role === 'owner' ? [['discount', 'Discount']] : [])]} /><${Field} label="Shown on the invoice as" name="what" required /><${Field} label=${`Amount (${its.currency})`} name="amount" type="number" min="1" step="1" required /><//>`}
    ${modal === 'family' && html`<${FormModal} title="Who pays" onClose=${() => { close(); }} onSubmit=${async (v) => { if (v.family !== child.family_id) await db.update('children', child.id, { family_id: v.family }); else await db.update('families', v.family, { name: v.name, phone: orNull(v.phone), email: orNull(v.email) }); location.reload(); }}>
      <${Field} label="Family" name="family" type="select" value=${child.family_id} options=${families.map((f) => [f.id, `${f.name}${f.phone ? `, ${f.phone}` : ''}`])} hint="Put brothers and sisters under one family to get one invoice and the sibling discount." />
      ${fam && html`<p class="muted">Or correct this family's details:</p><${Field} label="Name on the invoice" name="name" value=${fam.name} required /><${Field} label="Phone" name="phone" type="tel" value=${fam.phone} /><${Field} label="Email" name="email" type="email" value=${fam.email} />`}<//>`}`; }}<//>`;
}

export function Prices() {
  const { centre, me } = useApp();
  const [edit, setEdit] = useState(false);
  const data = useLoad(() => db.select('rate_cards', { filters: [['centre_id', 'eq', centre.id]], order: 'effective_from', desc: true }), [centre.id]);
  const today = dayIn(centre.timezone), m = (n) => cash(centre, n);
  return html`<${Loaded} of=${data}>${(cards) => { const c = cards.find((x) => x.effective_from <= today), later = cards.filter((x) => x.effective_from > today), v0 = c || cards[0] || {}; return html`
    ${later.map((x) => html`<${Notice}>New prices start on ${showDay(x.effective_from)}: hourly ${m(x.hourly_rate)}, half day ${m(x.half_day_price)}, full day ${m(x.full_day_price)}, monthly ${m(x.monthly_price)}.<//>`)}
    <${Panel} title=${'Prices at ' + centre.name} actions=${me.role === 'owner' && html`<button class="primary" onClick=${() => setEdit(true)}>${c ? 'Change prices' : 'Set prices'}</button>`}>${c ? html`<dl class="facts">
      <dt>From</dt><dd>${showDay(c.effective_from)}</dd><dt>Hourly</dt><dd>${m(c.hourly_rate)}. First ${c.grace_minutes} minutes free, then rounded up to ${c.round_minutes} minutes. Never more than the matching day price.</dd><dt>Half day</dt><dd>${m(c.half_day_price)}, up to ${+c.half_day_hours} hours</dd><dt>Full day</dt><dd>${m(c.full_day_price)}, up to ${+c.full_day_hours} hours. Extra time is charged hourly.</dd>
      <dt>Monthly unlimited</dt><dd>${m(c.monthly_price)}, in advance</dd><dt>Registration</dt><dd>${m(c.registration_fee)}</dd><dt>Brothers and sisters</dt><dd>${+c.sibling_discount}% off each child after the first</dd><dt>Late pickup</dt><dd>${m(c.late_fee)} per ${c.late_every_minutes} minutes, once ${c.late_grace_minutes} minutes past closing</dd><dt>Due</dt><dd>${c.due_days} days after the invoice</dd><dt>How to pay</dt><dd>${c.pay_to || 'Not set'}</dd></dl>`
      : html`<${Empty}>No prices yet. ${me.role === 'owner' ? '' : 'Only an owner can set them.'}<//>`}<//>
    ${edit && html`<${FormModal} title="Prices" submit="Save prices" onClose=${() => { setEdit(false); data.reload(); }} onSubmit=${async ({ from, ...v }) => { if (+v.full_day_price < +v.half_day_price || +v.full_day_hours <= +v.half_day_hours) throw new Error('A full day must be longer than a half day, and not cheaper.'); await db.rpc('set_rate_card', { p_centre: centre.id, p_from: from, p_card: v }); return 'Prices saved.'; }}><div class="form">
      <${Field} label="Start date" name="from" type="date" value=${c ? addDays(today, 1) : today} required wide hint="Days already invoiced keep their old price." />
      ${[['hourly_rate', 'Hourly rate'], ['half_day_price', 'Half-day price'], ['half_day_hours', 'Half day covers (hours)', 5, 0.25], ['full_day_price', 'Full-day price'], ['full_day_hours', 'Full day covers (hours)', 10, 0.25], ['monthly_price', 'Monthly price'], ['registration_fee', 'Registration fee', 0], ['sibling_discount', 'Sibling discount (%)', 0, 0.5], ['grace_minutes', 'Free minutes (hourly and extra time)', 10], ['round_minutes', 'Round up to (minutes)', 30], ['late_fee', 'Late pickup fee', 0], ['late_every_minutes', 'Charged for every (minutes)', 15], ['late_grace_minutes', 'Late pickup free minutes', 10], ['due_days', 'Days to pay', 7]]
        .map(([k, t, d, step]) => html`<${Field} key=${k} label=${t} name=${k} type="number" min="0" step=${step || 1} value=${v0[k] ?? d} required />`)}
      <${Field} label="How to pay, shown on every invoice" name="pay_to" type="area" rows="2" value=${v0.pay_to} wide hint="For example your mobile money number and name, or bank details." /></div><//>`}`; }}<//>`;
}
