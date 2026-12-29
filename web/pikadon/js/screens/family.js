// What a parent sees. It only uses the parent_ functions, which return nothing about other children.
import { useState, useMemo } from '../../vendor/preact-htm.js';
import { html, App, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Phone, dayIn, timeIn, showDay, showAt, addDays } from '../ui.js';
import { db, mode } from '../db.js';
import { Logo, Dots, Face } from '../brand.js';
import { SITE_URL } from '../../config.js';
import { KINDS, entryText } from '../day.js';
import { Thread, Photo, AREAS, LEVELS } from './parents.js';
import { FamilyServices, Passes, Rhythm, Keepsake } from './family-extras.js';
import { FamilyProgress } from './progress.js';
import { FamilyReminders } from './reminders.js';
import { Statement } from './finance.js';
import { cash, InvoicePaper, ReceiptPaper, PayState } from './money.js';

export function Family({ first, onSignOut, onBack, theme }) {
  const [message, setMessage] = useState('');
  const [pick, setPick] = useState(null), [tab, setTab] = useState('day');
  const home = useLoad(() => db.rpc('parent_home'), []);
  const h = home.data || first, kid = h.children.find((c) => c.id === pick) || h.children[0];
  const ctx = useMemo(() => ({ toast: setMessage }), []);
  if (!kid) return html`<div class="login"><div class="sheet"><h1>No access</h1><p>The centre has switched off your access. Please call them.</p><button onClick=${onSignOut}>Sign out</button></div></div>`;
  const tabs = [['day', 'Day'], ['progress', 'Progress'], ['messages', 'Messages', kid.unread || undefined], ['services', 'Services'], ['pickup', 'Pickup pass'], ['memories', 'Memories'], ...(kid.fees ? [['money', 'Invoices']] : [])];
  const now = tabs.some(([k]) => k === tab) ? tab : 'day', View = { day: Day, progress: FamilyProgress, messages: Talk, services: FamilyServices, pickup: Passes, memories: Memories, money: Bills }[now];
  return html`<${App.Provider} value=${ctx}>${mode === 'demo' && html`<div class="demo">Demo with sample data. Nothing here is a real child.</div>`}
    <div class="top"><${Logo} slim /><div class="actions">${theme}${onBack && html`<button class="link" onClick=${onBack}>Staff view</button>`}<button class="link" onClick=${onSignOut}>Sign out</button></div></div>
    <main class="family">${home.error && html`<${Notice} tone="warn">This page may be out of date. ${home.error.message}<//>`}
      ${h.children.length > 1 && html`<${Tabs} label="Child" value=${kid.id} onChange=${setPick} items=${h.children.map((c) => [c.id, c.name])} />`}
      <header class="page-head hero"><${Dots} /><${Face} name=${kid.name} big /><div class="grow"><h1>${kid.name}</h1><p class="muted">${[kid.room, kid.centre.name].filter(Boolean).join(', ')} <${Phone} n=${kid.centre.phone} /></p></div></header>
      ${h.notices.map((n) => html`<${Notice} key=${n.id}><b>${n.title}</b><br /><span class="pre">${n.body}</span><br /><small>${n.centre}, ${showAt(kid.centre.timezone, n.sent_at)}</small><//>`)}
      <${FamilyReminders} many=${h.children.length > 1} />
      <${Tabs} label="Section" value=${now} onChange=${setTab} items=${tabs} /><div key=${kid.id + now}><${View} kid=${kid} tz=${kid.centre.timezone} onRead=${() => kid.unread && home.reload()} /></div>${SITE_URL && html`<p class="muted"><a href=${SITE_URL}>Pikadon website</a></p>`}</main>
    ${message && html`<div class="toast" role="status">${message}</div>`}<//>`;
}

function Day({ kid, tz }) {
  const today = dayIn(tz), [day, setDay] = useState(today), t = (at) => timeIn(tz, at);
  const data = useLoad(() => db.rpc('parent_day', { p_child: kid.id, p_day: day }), [day]);
  return html`<div class="filters"><button onClick=${() => setDay(addDays(day, -1))}>Earlier</button><button disabled=${day >= today} onClick=${() => setDay(addDays(day, 1))}>Later</button></div>
    <${Loaded} of=${data}>${({ update: u, visits, entries, doses, absent }) => { const last = visits[visits.length - 1]; const items = [...entries.map((e) => ({ at: e.at, text: html`${KINDS[e.kind]}: ${entryText(e, t)}` })), ...doses.map((d) => ({ at: d.at, text: `Medicine: ${d.name} ${d.dose || ''}, ${d.outcome}` })),
        ...visits.flatMap((v) => [{ at: v.in, text: 'Arrived' }, ...(v.out ? [{ at: v.out, text: `Went home with ${v.collected_by}` }] : [])])].sort((a, b) => a.at.localeCompare(b.at));
      return html`<${Panel} title=${showDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}><p>${last ? last.out ? html`<${Badge}>Went home at ${t(last.out)}<//>` : html`<${Badge} tone="good">At the centre since ${t(last.in)}<//>` : absent ? html`<${Badge}>Absent<//>` : html`<${Badge}>Not signed in<//>`}</p>
        ${u && html`<div class="update"><p class="pre">${u.moment}</p>${u.note && html`<p class="pre">${u.note}</p>`}${u.tomorrow && html`<p class="pre"><b>For tomorrow:</b> ${u.tomorrow}</p>`}<small>${u.by}, ${t(u.sent_at)}</small></div>`}${!u && last && html`<p class="muted">The teacher's update usually arrives by 17:30.</p>`}<//>
      <${Panel} title="Through the day" flush>${items.length ? html`<ul class="todo">${items.map((x) => html`<li><span><b>${t(x.at)}</b> ${x.text}</span></li>`)}</ul>` : html`<${Empty}>Nothing recorded.<//>`}<//>`; }}<//>
    <${Rhythm} id=${kid.id} tz=${tz} load=${() => db.rpc('parent_rhythm', { p_child: kid.id })} />`;
}

const Talk = ({ kid, tz, onRead }) => html`<${Thread} title=${'Messages with ' + kid.centre.name} tz=${tz} load=${async () => { const list = await db.rpc('parent_messages', { p_child: kid.id }); onRead(); return list; }} send=${(b) => db.rpc('parent_send', { p_child: kid.id, p_body: b })} hint=${`Staff may not see this at once. If it is urgent, call${kid.centre.phone ? ' ' + kid.centre.phone : ''}.`} />`;

function Memories({ kid }) {
  const [book, setBook] = useState(false);
  return html`<section class="keep"><div><h2>${kid.name}'s book</h2><p>Photos, new skills and teachers' notes in one book you can print.</p></div><button class="primary" onClick=${() => setBook(true)}>Open the book</button></section><${Pictures} kid=${kid} /><${Steps} kid=${kid} />${book && html`<${Keepsake} kid=${kid} onClose=${() => setBook(false)} />`}`;
}

function Pictures({ kid }) {
  const data = useLoad(() => db.rpc('parent_photos', { p_child: kid.id }), []);
  return html`<${Panel} title="Photos">${!kid.photos && html`<${Notice}>You have not agreed to photos, so none are taken or shown. Tell the centre if you would like them.<//>`}<${Loaded} of=${data}>${(list) => list.length ? html`<div class="photos">${list.map((p) => html`<figure key=${p.id}><${Photo} id=${p.id} alt=${p.caption || 'Photo of ' + kid.name} /><figcaption>${p.caption && html`<b>${p.caption}</b>`}<small>${showDay(p.day)}</small></figcaption></figure>`)}</div>
    <p class="muted">Other children may be in these pictures. Please do not post them online.</p>` : html`<${Empty}>No photos yet.<//>`}<//><//>`;
}

function Steps({ kid }) {
  const data = useLoad(() => db.rpc('parent_milestones', { p_child: kid.id }), []);
  return html`<${Loaded} of=${data}>${(list) => list.length ? Object.entries(AREAS).filter(([k]) => list.some((m) => m.area === k)).map(([k, t]) => html`<${Panel} key=${k} title=${t} flush><ul class="todo">${list.filter((m) => m.area === k).map((m) => html`<li key=${m.id}><span><b>${m.skill}</b><br />${m.evidence}<br /><small>${showDay(m.observed_on)}</small></span><${Badge} tone=${LEVELS[m.status][1]}>${LEVELS[m.status][0]}<//></li>`)}</ul><//>`) : html`<${Panel}><${Empty}>The teachers have not recorded any yet.<//><//>`}<//>`;
}

function Bills({ kid, tz }) {
  const data = useLoad(() => db.rpc('parent_money', { p_child: kid.id }), []), [open, setOpen] = useState(null);
  const m = (n) => cash(kid.centre, n);
  return html`<${Loaded} of=${data}>${(d) => html`<${Panel}><p class="muted">${d.balance < 0 ? 'In credit' : 'Balance to pay'}</p><p class="big">${m(Math.abs(d.balance))}</p>${d.balance > 0 && d.invoices[0]?.pay_to && html`<p class="pre"><b>How to pay</b><br />${d.invoices[0].pay_to}</p>`}${d.invoices.length > 0 && html`<p class="after"><button onClick=${() => setOpen({ all: true })}>Open statement</button></p>`}<//>
    <${Panel} title="Invoices" flush>${d.invoices.length ? html`<table class="cards"><tbody>${d.invoices.map((i) => html`<tr key=${i.id}><td><span class="name">${i.number}</span><small>${showDay(i.issued_on)}</small></td><td>${m(i.total)}</td><td><${PayState} i=${i} today=${dayIn(tz)} m=${m} /></td><td class="right"><button onClick=${() => setOpen({ i })}>Open</button></td></tr>`)}</tbody></table>` : html`<${Empty}>No invoices yet.<//>`}<//>
    <${Panel} title="Payments received" flush>${d.payments.length ? html`<table class="cards"><tbody>${d.payments.map((p) => html`<tr key=${p.id}><td><span class="name">${p.receipt}</span><small>${showDay(p.received_on)}</small></td><td>${m(p.amount)}</td><td class="right"><button onClick=${() => setOpen({ p })}>Receipt</button></td></tr>`)}</tbody></table>` : html`<${Empty}>No payments yet.<//>`}<//>
    ${open?.all && html`<${Statement} name=${d.name} invoices=${d.invoices} payments=${d.payments} centre=${kid.centre} today=${dayIn(tz)} onClose=${() => setOpen(null)} />`}${open?.i && html`<${InvoicePaper} i=${open.i} centre=${kid.centre} onClose=${() => setOpen(null)} />`}${open?.p && html`<${ReceiptPaper} p=${open.p} name=${d.name} balance=${d.balance} centre=${kid.centre} onClose=${() => setOpen(null)} />`}`}<//>`;
}
