import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Field, FormModal, dayIn, showDay, showAt, addDays, orNull } from '../ui.js';
import { db, askNia } from '../db.js';
import { cash } from './money.js';
import { CATEGORIES } from './operations.js';
import { download } from './staff.js';

const pct = (a, b) => (b > 0 ? `${Math.round((100 * a) / b)}%` : '');
const n = (count, one, many) => `${count} ${count === 1 ? one : many || one + 's'}`;

export function Overview({ part }) {
  const { me, isManager } = useApp();
  const [tab, setTab] = useState(part || 'centres');
  if (!isManager) return html`<${Page} title="Overview"><${Notice}>Only managers can see this.<//><//>`;
  const View = { centres: Centres, finance: Finance, licences: Licences, link: Link }[tab] || Centres;
  return html`<${Page} title="Overview"><${Tabs} label="Overview" value=${tab} onChange=${setTab} items=${[['centres', me.centre_id ? 'Centre' : 'Centres'], ['finance', 'Finance'], ['licences', 'Licences'], ...(me.role === 'owner' ? [['link', 'NEXT OS']] : [])]} /><${View} /><//>`;
}

// What needs action, most serious first. Plain rules, so it always works and is always exact.
export function actions(c) {
  const m = (v) => cash(c, v);
  return [
    c.parents_not_told && `${n(c.parents_not_told, 'incident')} where the parent has not been told`,
    c.doses_unsettled && `${n(c.doses_unsettled, 'medicine dose')} without a second staff signature`,
    c.expired && `${n(c.expired, 'licence or certificate has', 'licences or certificates have')} expired`,
    c.drills_late && `${n(c.drills_late, 'safety drill')} overdue`,
    c.expiring_15 && `${n(c.expiring_15, 'licence or certificate expires', 'licences or certificates expire')} within 15 days`,
    c.families_overdue_21 && `${n(c.families_overdue_21, 'family is', 'families are')} more than 21 days overdue`,
    c.not_invoiced && `${m(c.not_invoiced)} of care not invoiced yet`,
    c.not_banked && `${m(c.not_banked)} received but not confirmed at the bank`,
    c.spending_waiting && `${n(c.spending_waiting, 'spending request')} waiting for an owner`,
    c.leave_waiting && `${n(c.leave_waiting, 'leave request')} waiting`,
    c.unread_messages && `${n(c.unread_messages, 'parent message')} not read`,
    c.open_repairs && `${n(c.open_repairs, 'repair')} open`,
    c.low_stock && `${n(c.low_stock, 'stock item')} low`,
  ].filter(Boolean);
}

const Rate = ({ v }) => v === null ? html`<span class="muted">No past days yet</span>` : html`<${Badge} tone=${v >= 95 ? 'good' : v >= 80 ? 'warn' : 'bad'}>${v}%<//>`;
function Centres() {
  const data = useLoad(() => db.rpc('owner_dashboard'), []);
  const ROWS = [
    ['Children', [['Enrolled', (c) => `${c.enrolled} of ${c.capacity} places ${c.capacity ? `(${pct(c.enrolled, c.capacity)})` : ''}`], ['Enquiries and waiting list', (c) => c.waiting], ['Came today', (c) => `${c.came_today} of ${c.expected_today} expected`], ['Staff on duty now', (c) => c.staff_on_duty]]],
    ['Money', [['Received, last 7 days', (c) => cash(c, c.received_week)], ['Received this month', (c) => cash(c, c.received_month)], ['Spent this month', (c) => cash(c, c.spent_month)], ['Overdue', (c) => c.overdue ? html`<${Badge} tone="bad">${cash(c, c.overdue)}<//>` : cash(c, 0)], ['Not invoiced yet', (c) => cash(c, c.not_invoiced)]]],
    ['Quality, last 7 days', [['Daily updates sent to parents', (c) => html`<${Rate} v=${c.updates_rate} />`], ['Daily cleaning signed', (c) => html`<${Rate} v=${c.cleaning_rate} />`]]],
    ['Safety', [['Incidents, 30 days', (c) => `${c.incidents_30}${c.serious_30 ? ` (${c.serious_30} serious)` : ''}`], ['Licences and certificates', (c) => !c.documents ? html`<${Badge} tone="warn">None recorded<//>` : c.expired ? html`<${Badge} tone="bad">${c.expired} expired<//>` : c.expiring_15 + c.expiring_60 ? html`<${Badge} tone="warn">${c.expiring_15 + c.expiring_60} expiring<//>` : html`<${Badge} tone="good">All valid<//>`], ['Drills', (c) => c.drills_late ? html`<${Badge} tone="bad">${c.drills_late} overdue<//>` : html`<${Badge} tone="good">Up to date<//>`]]],
  ];
  return html`<${Loaded} of=${data}>${(list) => html`<${Panel} title="What needs action">${list.map((c) => { const todo = actions(c); return html`<div key=${c.id} class="summary">${list.length > 1 && html`<h3>${c.name}</h3>`}${todo.length ? html`<ul>${todo.map((t) => html`<li>${t}</li>`)}</ul>` : html`<p class="muted">Nothing is waiting.</p>`}</div>`; })}<${Nia} /><//>
    <${Panel} flush><table class="cards compare"><thead><tr><th></th>${list.map((c) => html`<th>${c.name}</th>`)}</tr></thead><tbody>${ROWS.map(([group, rows]) => html`<tr class="group"><th colspan=${list.length + 1}>${group}</th></tr>${rows.map(([label, show]) => html`<tr><td>${label}</td>${list.map((c) => html`<td data-l=${list.length > 1 ? c.name : undefined}>${show(c)}</td>`)}</tr>`)}`)}</tbody></table><//>`}<//>`;
}

function Nia() {
  const [state, set] = useState({});
  if (!askNia) return null;
  const go = async () => { set({ busy: true }); try { set({ text: await askNia() }); } catch (e) { set({ error: e.message }); } };
  return html`<div class="nia">${state.text && html`<p>${state.text}</p><p class="muted">Written by Nia, an AI, from the totals on this page. Check the figures before you act.</p>`}${state.error && html`<${Notice} tone="warn">${state.error} The list above is complete without it.<//>`}
    ${!state.text && html`<button disabled=${state.busy} onClick=${go}>${state.busy ? 'Nia is writing…' : 'Ask Nia for a summary'}</button>`}</div>`;
}

function Finance() {
  const { centre, me } = useApp();
  const [month, setMonth] = useState(dayIn(centre.timezone).slice(0, 7)), [edit, setEdit] = useState(false);
  const data = useLoad(() => db.rpc('finance_report', { p_centre: centre.id, p_month: month + '-01' }), [centre.id, month]), m = (v) => cash(centre, v);
  const name = (d) => showDay(d, { month: 'long', year: 'numeric' });
  return html`<div class="filters"><input type="month" aria-label="Month" value=${month} onChange=${(e) => /^\d{4}-\d{2}$/.test(e.target.value) && setMonth(e.target.value)} /></div><${Loaded} of=${data}>${(r) => {
    const cats = Object.keys(CATEGORIES), spent = cats.reduce((s, k) => s + (r.spent[k] || 0), 0), planned = cats.reduce((s, k) => s + (r.budget[k] || 0), 0), left = r.received - spent, line = (label, real, plan, cost) => [label, real, plan, plan ? real - plan : null, cost];
    const rows = [line('Money received', r.received, r.budget.income || 0), ...cats.map((k) => line(CATEGORIES[k], r.spent[k] || 0, r.budget[k] || 0, true)), line('All spending', spent, planned, true)];
    return html`<div class="stats four"><div><b>${m(r.received)}</b><span>Received</span></div><div><b>${m(spent)}</b><span>Spent</span></div><div><b>${m(left)}</b><span>Left over${r.received ? `, ${pct(left, r.received)} of received` : ''}</span></div><div><b>${pct(r.spent.salaries || 0, r.received) || 'None'}</b><span>Salaries, share of received</span></div></div>
    <${Panel} title=${name(month + '-01')} flush actions=${html`${me.role === 'owner' && html`<button onClick=${() => setEdit(true)}>Set budget</button>`}<button onClick=${() => download(`finance-${centre.code}-${month}.csv`, [['Line', 'Actual', 'Budget', 'Difference'], ...rows.map((x) => x.slice(0, 4))])}>Download for Excel</button>`}><table class="cards"><thead><tr><th>Line</th><th class="num">Actual</th><th class="num">Budget</th><th class="num">Difference</th></tr></thead><tbody>
      ${rows.map(([label, real, plan, diff, cost]) => html`<tr key=${label}><td class="name">${label}</td><td class="num" data-l="Actual">${m(real)}</td><td class="num" data-l="Budget">${plan ? m(plan) : 'Not set'}</td><td class="num" data-l="Difference">${diff === null ? '' : (cost ? diff > 0 : diff < 0) ? html`<${Badge} tone="bad">${m(diff)}<//>` : m(diff)}</td></tr>`)}</tbody></table>
      <p class="pad muted">Received counts payments by the day they came in. Spent counts only approved spending with a receipt in Operations, so record salaries and rent there too. Invoiced this month: ${m(r.invoiced)}.</p><//>
    <${Panel} title="Six months" flush><table class="cards"><thead><tr><th>Month</th><th class="num">Received</th><th class="num">Spent</th><th class="num">Left over</th></tr></thead><tbody>${r.months.map((x) => html`<tr key=${x.month}><td>${name(x.month)}</td><td class="num" data-l="Received">${m(x.received)}</td><td class="num" data-l="Spent">${m(x.spent)}</td><td class="num" data-l="Left over">${m(x.received - x.spent)}</td></tr>`)}</tbody></table><//>
    ${edit && html`<${FormModal} title=${`Budget, ${name(month + '-01')}`} submit="Save budget" onClose=${() => { setEdit(false); data.reload(); }} onSubmit=${async (v) => { await db.rpc('set_budget', { p_centre: centre.id, p_month: month + '-01', p_amounts: v }); return 'Budget saved.'; }}><p class="muted">In ${centre.currency}. Leave a line empty for no budget.</p><div class="form">${[['income', 'Money to receive'], ...Object.entries(CATEGORIES)].map(([k, t]) => html`<${Field} key=${k} label=${t} name=${k} type="number" min="0" step="1" value=${r.budget[k]} />`)}</div><//>`}`; }}<//>`;
}

function Licences() {
  const { centre, members, memberName } = useApp();
  const today = dayIn(centre.timezone), [edit, setEdit] = useState(null);
  const data = useLoad(() => db.select('compliance_items', { filters: [['centre_id', 'eq', centre.id], ['active', 'eq', true]], order: 'expires_on' }), [centre.id]);
  const state = (d) => { const left = Math.round((Date.parse(d) - Date.parse(today)) / 864e5); return left < 0 ? ['Expired', 'bad'] : [left > 60 ? 'Valid' : left === 0 ? 'Expires today' : `${n(left, 'day')} left`, left > 60 ? 'good' : left > 30 ? 'info' : left > 15 ? 'warn' : 'bad']; };
  return html`<${Loaded} of=${data}>${(list) => html`<${Panel} title="Licences and certificates" flush actions=${html`<button class="primary" onClick=${() => setEdit({})}>Add</button>`}>${list.length ? html`<table class="cards"><thead><tr><th>What</th><th>For</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>${list.map((x) => html`<tr key=${x.id}><td><span class="name">${x.title}</span><small>${x.reference}</small></td><td>${x.member_id ? memberName(x.member_id) : 'The centre'}</td><td class="nowrap">${showDay(x.expires_on)}</td><td><${Badge} tone=${state(x.expires_on)[1]}>${state(x.expires_on)[0]}<//>${x.renewal_filed_on && html`<small>Renewal sent ${showDay(x.renewal_filed_on)}</small>`}</td><td class="right"><button onClick=${() => setEdit(x)}>Update</button></td></tr>`)}</tbody></table>`
    : html`<${Empty}>Nothing recorded yet. Add the operating licence, fire and health certificates, insurance, and each person's first aid and background check.<//>`}<//><p class="muted">Pikadon shows these on Today from 60 days before they expire.</p>`}<//>
    ${edit && html`<${FormModal} title=${edit.id ? edit.title : 'Add licence or certificate'} onClose=${() => { setEdit(null); data.reload(); }} onSubmit=${async (v) => { const r = { title: v.title, reference: orNull(v.ref), expires_on: v.exp, renewal_filed_on: orNull(v.filed) }; if (edit.id) await db.update('compliance_items', edit.id, { ...r, active: !v.off }); else await db.insert('compliance_items', { ...r, centre_id: centre.id, member_id: orNull(v.who) }); return 'Saved.'; }}><${Field} label="What" name="title" value=${edit.title} required />${!edit.id && html`<${Field} label="For" name="who" type="select" options=${[['', 'The centre'], ...members.filter((p) => p.active && (!p.centre_id || p.centre_id === centre.id)).map((p) => [p.id, p.full_name])]} />`}<${Field} label="Number" name="ref" value=${edit.reference} /><${Field} label="Expires on" name="exp" type="date" value=${edit.expires_on} required /><${Field} label="Renewal sent on" name="filed" type="date" max=${today} value=${edit.renewal_filed_on} />${edit.id && html`<${Field} type="check" name="off" label="No longer needed" />`}<//>`}`;
}

function Link() {
  const { centre, toast } = useApp();
  const [key, setKey] = useState('');
  const data = useLoad(async () => (await db.rpc('fleet_link_status')) || {}, []);
  const run = async (fn, said) => { try { await fn(); toast(said); } catch (e) { toast(e.message); } data.reload(); };
  return html`<${Loaded} of=${data}>${(s) => html`<${Panel} title="Show Pikadon in NEXT OS"><p>NEXT OS can show totals for your centres: children, attendance, money and safety counts. It never receives the name of a child, a parent or a member of staff.</p>
    <p>${s.created_at ? html`<${Badge} tone="good">Key made ${showAt(centre.timezone, s.created_at)}<//> ${s.last_used_at ? `Last read ${showAt(centre.timezone, s.last_used_at)}.` : 'NEXT OS has not used it yet.'}` : html`<${Badge}>Not connected<//>`}</p>
    ${key && html`<${Notice} tone="warn">Copy this key now. It is shown once. Give it only to the person who sets up the NEXT OS server.<p><code>${key}</code></p><//>`}
    <div class="actions"><button class="primary" onClick=${() => (!s.created_at || confirm('Make a new key? The old one stops working at once.')) && run(async () => setKey(await db.rpc('create_fleet_link')), 'Key made.')}>${s.created_at ? 'Make a new key' : 'Make a key'}</button>${s.created_at && html`<button onClick=${() => confirm('Disconnect NEXT OS?') && run(async () => { await db.rpc('revoke_fleet_link'); setKey(''); }, 'Disconnected.')}>Disconnect</button>`}</div><//>`}<//>`;
}
