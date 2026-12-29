// Money at a glance: in and out, who owes and how late, what is due next, and a family's statement.
import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Panel, Loaded, useLoad, Badge, Empty, Field, FormModal, showDay, addDays } from '../ui.js';
import { db } from '../db.js';
import { CATEGORIES } from './operations.js';
import { Columns } from './progress.js';
import { cash, Paper, METHODS } from './money.js';

const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
const Lines = ({ rows, m }) => { const top = Math.max(1, ...rows.map(([, v]) => v)); return html`<div class="lines">${rows.map(([t, v, note]) => html`<div key=${t}><span>${t}${note && html` <small>${note}</small>`}</span><b>${m(v)}</b><i style=${{ width: `${(v / top) * 100}%` }}></i></div>`)}</div>`; };

export function MoneyOverview({ today, families, invoices, onRemind }) {
  const { centre, me } = useApp(), [adding, setAdding] = useState(false), m = (n) => cash(centre, n);
  const report = useLoad(() => db.rpc('finance_report', { p_centre: centre.id, p_month: today }), [centre.id]);
  const unpaid = invoices.filter((i) => i.paid < i.total), late = (i) => Math.round((Date.parse(today) - Date.parse(i.due_on)) / 864e5), owed = (a, b) => { const l = unpaid.filter((i) => late(i) >= a && late(i) <= b), f = new Set(l.map((i) => i.family_id)).size; return [sum(l, (i) => i.total - i.paid), f ? `${f} famil${f > 1 ? 'ies' : 'y'}` : '']; };
  const soon = unpaid.filter((i) => i.due_on >= today && i.due_on <= addDays(today, 14)).sort((a, b) => a.due_on.localeCompare(b.due_on));
  return html`<${Loaded} of=${report}>${(r) => {
    const now = r.months[r.months.length - 1], spent = Object.entries(r.spent).sort((a, b) => b[1] - a[1]), name = (d) => showDay(d, { month: 'long', year: 'numeric' });
    return html`<${Panel} title="Money in and out" actions=${html`<a class="button" href="#/overview/finance">Full report</a>${me.role === 'owner' && html`<button class="primary" onClick=${() => setAdding(true)}>Record spending</button>`}`}>
        <${Columns} rows=${r.months} series=${[{ key: 'received', label: 'Received', tone: 'in' }, { key: 'spent', label: 'Spent', tone: 'out' }]} text=${m} label="Money received and spent in each of the last six months. The numbers are in the table below." headline=${html`This month: <b>${m(now.received)}</b> received, <b>${m(now.spent)}</b> spent, <b>${m(Math.abs(now.received - now.spent))}</b> ${now.received >= now.spent ? 'left over' : 'short'}`} />
        <details><summary>See the numbers</summary><table><thead><tr><th>Month</th><th class="num">Received</th><th class="num">Spent</th></tr></thead><tbody>${r.months.map((x) => html`<tr key=${x.month}><td>${name(x.month)}</td><td class="num">${m(x.received)}</td><td class="num">${m(x.spent)}</td></tr>`)}</tbody></table></details><//>
      <div class="cols"><${Panel} title="Owed to you" actions=${unpaid.some((i) => late(i) >= 3) && html`<button onClick=${onRemind}>Send reminders</button>`}>${unpaid.length ? html`<${Lines} m=${m} rows=${[['Not due yet', ...owed(-9999, 0)], ['1 to 7 days late', ...owed(1, 7)], ['8 to 30 days late', ...owed(8, 30)], ['Over 30 days late', ...owed(31, 9999)]]} />` : html`<${Empty}>Every invoice is paid.<//>`}<//>
        <${Panel} title="Spent this month">${spent.length ? html`<${Lines} m=${m} rows=${spent.map(([k, v]) => [CATEGORIES[k], v, r.budget[k] ? `budget ${m(r.budget[k])}` : ''])} />` : html`<${Empty}>No spending recorded this month.<//>`}<//></div>
      <${Panel} title="Due in the next 14 days" flush>${soon.length ? html`<ul class="todo">${soon.map((i) => html`<li key=${i.id}><span><b>${families.find((f) => f.id === i.family_id)?.name}</b><br /><small>${i.number}, due ${showDay(i.due_on, { weekday: 'short', day: 'numeric', month: 'short' })}</small></span><b>${m(i.total - i.paid)}</b></li>`)}</ul>` : html`<${Empty}>Nothing falls due.<//>`}<//>
      ${adding && html`<${FormModal} title="Record spending" onClose=${() => { setAdding(false); report.reload(); }} onSubmit=${async (v) => { await db.rpc('record_spending', { p_centre: centre.id, p_category: v.cat, p_description: v.what, p_amount: Number(v.amt), p_paid_on: v.day, p_receipt: v.ref }); return 'Saved.'; }}><p class="muted">For money already paid, such as rent or salaries. Managers ask first, under Operations.</p><${Field} label="Type" name="cat" type="select" options=${Object.entries(CATEGORIES)} /><${Field} label="What for" name="what" required /><${Field} label=${`Paid (${centre.currency})`} name="amt" type="number" min="1" step="1" required /><${Field} label="Date" name="day" type="date" max=${today} value=${today} required /><${Field} label="Receipt or reference" name="ref" required /><//>`}`;
  }}<//>`;
}

export function Statement({ name, invoices, payments, centre, today, onClose }) {
  const m = (n) => cash(centre, n); let left = 0;
  const rows = [...invoices.map((i) => ({ day: i.issued_on, what: 'Invoice ' + i.number, add: i.total })), ...payments.map((p) => ({ day: p.received_on, what: `Payment ${p.receipt}, ${METHODS.find(([k]) => k === p.method)[1].toLowerCase()}`, add: -p.amount }))].sort((a, b) => a.day.localeCompare(b.day) || b.add - a.add).map((r) => ({ ...r, left: (left += r.add) }));
  return html`<${Paper} title=${'Statement: ' + name} centre=${centre} onClose=${onClose}><div><h2>Statement for ${name}</h2><p class="muted">As of ${showDay(today)}</p></div><div class="scroll"><table class="statement"><thead><tr><th>Date</th><th>What</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead><tbody>${rows.map((r) => html`<tr key=${r.what}><td class="nowrap">${showDay(r.day)}</td><td>${r.what}</td><td class="num">${m(r.add)}</td><td class="num">${m(r.left)}</td></tr>`)}</tbody></table></div>
    <p>${left > 0 ? html`To pay: <b>${m(left)}</b>` : left < 0 ? html`In credit: <b>${m(-left)}</b>` : html`<${Badge} tone="good">Paid up<//>`}</p><//>`;
}
