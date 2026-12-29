// Premium services, the headcount, the live board and early signs. Parents' side is in family-extras.js.
import { useState, useEffect } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Field, FormModal, nameOf, dayIn, showDay, showAt, timeIn, addDays, orNull } from '../ui.js';
import { db } from '../db.js';
import { Logo, Icon } from '../brand.js';
import { useDay, asleep } from '../day.js';
import { cash } from './money.js';

export const SERVICE_KINDS = { care: 'Extra care', transport: 'Transport', learning: 'Lessons', food: 'Food', celebration: 'Celebrations', keepsake: 'Keepsakes' };
export const BOOKING = { requested: ['Waiting for the centre', 'warn'], confirmed: ['Confirmed', 'good'], declined: ['Declined', ''], cancelled: ['Cancelled', ''] };
export const priceOf = (centre, s) => (s.price ? `${cash(centre, s.price)} per ${s.unit}` : 'Included');

// ── Services: orders to answer, what is coming up, and the catalogue ──
export function Services() {
  const { centre, isManager, toast } = useApp();
  const [tab, setTab] = useState('orders'), [modal, setModal] = useState(null);
  const today = dayIn(centre.timezone), at = ['centre_id', 'eq', centre.id];
  const data = useLoad(async () => {
    const [services, bookings, children] = await Promise.all([db.select('services', { filters: [at], order: 'name' }), db.select('service_bookings', { filters: [at, ['day', 'gte', addDays(today, -60)]], order: 'day' }), db.select('children', { filters: [at] })]);
    return { services, bookings: bookings.map((b) => ({ ...b, child: children.find((c) => c.id === b.child_id) })) };
  }, [centre.id]);
  const close = () => { setModal(null); data.reload(); };
  const approve = async (b) => { try { await db.rpc('decide_booking', { p_id: b.id, p_approve: true }); toast('Confirmed. The parent can see it.'); } catch (e) { toast(e.message); } data.reload(); };
  return html`<${Loaded} of=${data}>${({ services, bookings }) => {
    const waiting = bookings.filter((b) => b.status === 'requested'), coming = bookings.filter((b) => b.status === 'confirmed' && b.day >= today), month = bookings.filter((b) => b.status === 'confirmed' && b.day.startsWith(today.slice(0, 7)));
    const row = (b, actions) => html`<tr key=${b.id}><td><span class="name">${b.name}</span><small>${showDay(b.day, { weekday: 'short', day: 'numeric', month: 'short' })}</small></td><td><a href=${'#/children/' + b.child_id}>${nameOf(b.child)}</a><small>Ordered by ${b.requested_name}</small></td>
      <td>${b.note || ''}</td><td class="num" data-l="Price">${b.price ? cash(centre, b.price) : 'Included'}</td><td class="right">${actions}</td></tr>`;
    const table = (rows, act, none) => rows.length ? html`<table class="cards"><thead><tr><th>Service</th><th>Child</th><th>Note</th><th class="num">Price</th><th></th></tr></thead><tbody>${rows.map((b) => row(b, act(b)))}</tbody></table>` : html`<${Empty}>${none}<//>`;
    return html`<${Page} title="Premium services" sub="Extras that families order in their app. Confirmed orders go on the next invoice." actions=${isManager && html`<button class="primary" onClick=${() => { setTab('list'); setModal({ type: 'service' }); }}>Add service</button>`}>
      ${isManager && html`<div class="stats three"><div><b>${waiting.length}</b><span>Orders to answer</span></div><div><b>${coming.length}</b><span>Confirmed ahead</span></div><div><b>${cash(centre, month.reduce((t, b) => t + b.price, 0))}</b><span>Confirmed this month</span></div></div>`}
      <${Tabs} label="Services" value=${tab} onChange=${setTab} items=${[['orders', 'Orders', waiting.length], ['coming', 'Coming up', coming.length], ['list', 'What we offer', services.filter((s) => s.active).length]]} />
      ${tab === 'orders' ? html`<${Panel} flush>${table(waiting, (b) => isManager ? html`<div class="actions"><button class="primary" onClick=${() => approve(b)}>Confirm</button><button onClick=${() => setModal({ type: 'decline', b })}>Decline</button></div>` : html`<span class="muted">A manager answers</span>`, 'No orders are waiting.')}<//>`
        : tab === 'coming' ? html`<${Panel} flush>${table(coming, (b) => isManager && html`<button onClick=${() => setModal({ type: 'cancel', b })}>Cancel</button>`, 'Nothing is booked ahead.')}<//>`
        : services.length ? html`<div class="offers">${services.map((s) => html`<article key=${s.id} class=${'offer' + (s.active ? '' : ' off')}><small>${SERVICE_KINDS[s.kind]}</small><h2>${s.name}</h2><p>${s.description}</p><p class="price">${priceOf(centre, s)}</p><small>${s.places ? `${s.places} place${s.places > 1 ? "s" : ""} a day. ` : ''}${s.notice_days ? `${s.notice_days} day${s.notice_days > 1 ? 's' : ''} notice.` : 'Can be ordered for today.'}</small>
            ${isManager && html`<div class="actions"><button onClick=${() => setModal({ type: 'service', s })}>Edit</button>${!s.active && html`<${Badge}>Not on offer<//>`}</div>`}</article>`)}</div>` : html`<${Panel}><${Empty}>Nothing on offer yet.${isManager ? ' Add the first service.' : ''}<//><//>`}
      ${modal?.type === 'service' && html`<${ServiceForm} s=${modal.s} onClose=${close} />`}
      ${modal?.type === 'decline' && html`<${FormModal} title=${'Decline ' + modal.b.name} submit="Decline" onClose=${close} onSubmit=${async (v) => { await db.rpc('decide_booking', { p_id: modal.b.id, p_approve: false, p_reply: v.why }); return 'Declined. The parent can see your reason.'; }}><${Field} label="Reason for the parent" name="why" type="area" rows="2" required /><//>`}
      ${modal?.type === 'cancel' && html`<${FormModal} title=${'Cancel ' + modal.b.name} submit="Cancel this order" danger onClose=${close} onSubmit=${async (v) => { await db.rpc('cancel_booking', { p_id: modal.b.id, p_reason: v.why }); return 'Cancelled. It will not be charged.'; }}><${Field} label="Reason for the parent" name="why" type="area" rows="2" required /><//>`}<//>`;
  }}<//>`;
}

function ServiceForm({ s, onClose }) {
  const { centre } = useApp();
  return html`<${FormModal} title=${s ? 'Edit service' : 'Add service'} onClose=${onClose} onSubmit=${async (v) => {
      const price = Number(v.price.replace(/[,\s]/g, '')), row = { name: v.name, kind: v.kind, description: v.about, price, unit: v.unit, places: orNull(v.places) && Number(v.places), notice_days: Number(v.notice) };
      if (!Number.isInteger(price) || price < 0) throw new Error('Write the price as a whole number.');
      if (s) await db.update('services', s.id, { ...row, active: v.active }); else await db.insert('services', { centre_id: centre.id, ...row });
      return 'Saved.';
    }}><div class="form"><${Field} label="Name" name="name" value=${s?.name} required /><${Field} label="Type" name="kind" type="select" value=${s?.kind} options=${Object.entries(SERVICE_KINDS)} />
    <${Field} label="What families get" name="about" type="area" rows="2" value=${s?.description} required wide />
    <${Field} label=${`Price (${centre.currency})`} name="price" inputmode="numeric" value=${s?.price} required hint="0 means included in the fees." /><${Field} label="Price is for one" name="unit" value=${s?.unit} required hint="For example: evening, trip, lesson." />
    <${Field} label="Places each day" name="places" type="number" min="1" value=${s?.places} hint="Leave empty for no limit." /><${Field} label="Days of notice" name="notice" type="number" min="0" max="60" value=${s?.notice_days ?? 1} required />
    ${s && html`<${Field} type="check" name="active" label="On offer" value=${s.active} wide />`}</div>${s && html`<p class="muted">Orders already made keep their old price.</p>`}<//>`;
}

// ── Early signs: each child against their own usual ──
export function EarlySigns({ list }) {
  const { centre } = useApp();
  const signs = useLoad(() => db.rpc('early_signs', { p_centre: centre.id }), [centre.id]);
  if (!signs.data?.length) return signs.error ? html`<${Notice} tone="warn">Early signs could not be checked. ${signs.error.message}<//>` : null;
  return html`<${Panel} title="Early signs" flush><ul class="todo">${signs.data.map((s) => html`<li key=${s.child_id + s.sign}><span><b>${nameOf(list.find((c) => c.id === s.child_id))}: ${s.sign.toLowerCase()}.</b> ${s.detail}</span><a href=${`#/children/${s.child_id}/days`}>See the pattern</a></li>`)}</ul>
    <p class="muted pad">Compares each child with their own usual, not with others. It is not a diagnosis. Look, and ask the parent.</p><//>`;
}

// ── Headcount ──
const EVENTS = { fire: 'Fire', lockdown: 'Lockdown', missing_child: 'Missing child' };
const openCount = async (centre) => (await db.select('headcounts', { filters: [['centre_id', 'eq', centre.id], ['ended_at', 'is_null']] }))[0] || null;

export function HeadcountBar() {
  const { centre } = useApp();
  const open = useLoad(async () => ({ h: await openCount(centre) }), [centre.id]);
  const h = open.data?.h;
  return h ? html`<a class="alarm" role="alert" href="#/headcount"><b>${h.drill ? 'Drill' : 'Emergency'}: ${EVENTS[h.kind].toLowerCase()} headcount is running.</b> Open the list</a>` : null;
}

export function Headcount() {
  const { centre, memberName, toast } = useApp();
  const [ending, setEnding] = useState(false), [seen, setSeen] = useState({});
  const data = useLoad(async () => {
    const h = await openCount(centre);
    return { h, people: h ? await db.select('headcount_people', { filters: [['headcount_id', 'eq', h.id]], order: 'name' }) : [], past: h ? [] : await db.select('headcounts', { filters: [['centre_id', 'eq', centre.id]], order: 'started_at', desc: true, limit: 20 }) };
  }, [centre.id]);
  const running = !!data.data?.h, [, tick] = useState(0);
  useEffect(() => { if (!running) return; let n = 0; const t = setInterval(() => { tick(Date.now()); if (++n % 4 === 0) data.reload(); }, 1000); return () => clearInterval(t); }, [running, data.reload]);
  const act = async (fn) => { try { await fn(); } catch (e) { toast(e.message); } await data.reload(); setSeen({}); };
  return html`<${Loaded} of=${data}>${({ h, people, past }) => {
    if (!h) return html`<${Page} title="Headcount" sub="One tap lists every child and adult inside right now. Any phone at the centre can tick them off."><${Panel} title="Start a headcount"><div class="startcount">${Object.entries(EVENTS).map(([k, t]) => html`<div key=${k}><h3>${t}</h3><div class="actions"><button onClick=${() => act(() => db.rpc('start_headcount', { p_centre: centre.id, p_kind: k, p_drill: true }))}>Drill</button><button class="danger" onClick=${() => act(() => db.rpc('start_headcount', { p_centre: centre.id, p_kind: k, p_drill: false }))}>Emergency</button></div></div>`)}</div>
        <p class="muted">Get everyone out first. This needs a phone signal, so keep the paper register by the door too.</p><//>
      <${Panel} title="Earlier headcounts" flush>${past.length ? html`<ul class="todo">${past.map((p) => html`<li key=${p.id}><span><b>${EVENTS[p.kind]}${p.drill ? ' drill' : ''}</b>, ${showAt(centre.timezone, p.started_at)}, ${Math.max(1, Math.round((Date.parse(p.ended_at) - Date.parse(p.started_at)) / 6e4))} min. ${p.outcome || 'Everyone counted.'}<br /><small>Started by ${memberName(p.started_by)}</small></span></li>`)}</ul>` : html`<${Empty}>None yet.<//>`}<//><//>`;
    const safe = (p) => seen[p.id] ?? !!p.safe_at, done = people.filter(safe).length, secs = Math.max(0, Math.floor((Date.now() - Date.parse(h.started_at)) / 1000));
    const mark = async (p) => { const to = !safe(p); setSeen((s) => ({ ...s, [p.id]: to })); try { await db.rpc('mark_safe', { p_person: p.id, p_safe: to }); await data.reload(); } catch (e) { toast(e.message); } setSeen(({ [p.id]: _, ...rest }) => rest); };
    const end = (outcome) => db.rpc('end_headcount', { p_id: h.id, p_outcome: outcome || null });
    return html`<${Page} hero title=${`${done} of ${people.length} safe`} sub=${`${EVENTS[h.kind]}${h.drill ? ' drill' : ' emergency'}. ${Math.floor(secs / 60)} min ${String(secs % 60).padStart(2, '0')} s. Tap a name when you see the person.`}
        actions=${html`<button class="primary" onClick=${() => (done === people.length ? act(() => end()) : setEnding(true))}>${done === people.length ? 'Everyone is safe. End' : 'End headcount'}</button>`}>
      ${[...new Set(people.map((p) => (p.member_id ? 'Adults' : p.room || 'No room')))].sort((a, b) => (a === 'Adults') - (b === 'Adults') || a.localeCompare(b)).map((g) => html`<h2 class="group" key=${g}>${g}</h2><div class="roll">${people.filter((p) => (p.member_id ? 'Adults' : p.room || 'No room') === g).map((p) => html`<button key=${p.id} aria-pressed=${safe(p)} onClick=${() => mark(p)}><b>${p.name}</b><span>${safe(p) ? 'Safe' : 'Not seen yet'}</span></button>`)}</div>`)}
      ${ending && html`<${FormModal} title="Not everyone is counted" submit="End anyway" danger onClose=${() => { setEnding(false); data.reload(); }} onSubmit=${async (v) => { await end(v.what); return 'Headcount ended.'; }}><${Notice} tone="bad"><b>Not seen:</b> ${people.filter((p) => !safe(p)).map((p) => p.name).join(', ')}<//><${Field} label="What happened to them?" name="what" type="area" required /><//>`}<//>`;
  }}<//>`;
}

// ── Live board: a wall screen. No child's name, allergy or photo, because visitors can see it. ──
export function Board() {
  const { centre, rooms } = useApp();
  const day = useDay(centre), team = useLoad(() => db.rpc('staff_now', { p_centre: centre.id }), [centre.id]);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(Date.now()), 1000); return () => clearInterval(t); }, []);
  return html`<div class="board"><header><${Logo} /><div><b class="time">${timeIn(centre.timezone, new Date())}</b><span>${showDay(dayIn(centre.timezone), { weekday: 'long', day: 'numeric', month: 'long' })}</span></div></header>
    <${Loaded} of=${day}>${({ list }) => { const inside = list.filter((c) => c.state === 'in'), staff = team.data || []; return html`
      <div class="boardsum"><div><b>${inside.length}</b><span>children here</span></div><div><b>${staff.length}</b><span>staff here</span></div><div><b>${list.filter((c) => c.state === 'due').length}</b><span>still to arrive</span></div><div><b>${list.filter((c) => c.state === 'left').length}</b><span>gone home</span></div></div>
      <div class="boardrooms">${rooms.map((r) => { const here = inside.filter((c) => c.room_id === r.id), n = staff.filter((t) => t.room_id === r.id).length, need = r.children_per_staff ? Math.ceil(here.length / r.children_per_staff) : 0, short = team.data && n < need, over = r.capacity && here.length > r.capacity;
        return html`<section key=${r.id}><h2>${r.name}</h2><b class="n">${here.length}<small>${r.capacity ? ` of ${r.capacity}` : ''}</small></b><p>${n} staff${need ? `, ${need} needed` : ''}. ${here.filter(asleep).length} asleep.</p><${Badge} tone=${short || over ? 'bad' : 'good'}>${over ? 'Over capacity' : short ? 'Needs staff' : here.length ? 'Covered' : 'Empty'}<//></section>`; })}</div>`; }}<//>
    <footer><span>No names are shown, so this can hang where visitors see it.</span><div class="actions"><button onClick=${() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}>Full screen</button><a class="button" href="#/today">Back to Pikadon</a></div></footer></div>`;
}
