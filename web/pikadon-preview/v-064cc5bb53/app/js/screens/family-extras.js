// The parent's side of premium: services, pickup passes, rhythms and the keepsake book.
import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Panel, Loaded, useLoad, Badge, Empty, Notice, Field, Modal, FormModal, dayIn, showDay, addDays } from '../ui.js';
import { db } from '../db.js';
import { Logo } from '../brand.js';
import { Photo } from './parents.js';
import { cash } from './money.js';
import { SERVICE_KINDS, BOOKING, priceOf } from './premium.js';

export function FamilyServices({ kid, tz }) {
  const { toast } = useApp(), [pick, setPick] = useState(null);
  const data = useLoad(() => db.rpc('parent_services', { p_child: kid.id }), []);
  const cancel = async (b) => { if (!confirm(`Cancel ${b.name} on ${showDay(b.day)}?`)) return; try { await db.rpc('parent_cancel_order', { p_id: b.id }); toast('Cancelled.'); } catch (e) { toast(e.message); } data.reload(); };
  return html`<${Loaded} of=${data}>${({ services, bookings, can_order }) => html`
    ${bookings.length > 0 && html`<${Panel} title="Your orders" flush><ul class="todo">${bookings.map((b) => html`<li key=${b.id}><span><b>${b.name}</b>, ${showDay(b.day, { weekday: 'short', day: 'numeric', month: 'short' })}${b.price ? `, ${cash(kid.centre, b.price)}` : ''}${b.reply && html`<br /><small>${b.reply}</small>`}</span>
      <span class="actions"><${Badge} tone=${BOOKING[b.status][1]}>${BOOKING[b.status][0]}<//>${can_order && (b.status === 'requested' || (b.status === 'confirmed' && b.day > dayIn(tz))) && html`<button onClick=${() => cancel(b)}>Cancel</button>`}</span></li>`)}</ul><//>`}
    ${!can_order && html`<${Notice}>Orders are made by the parent who receives the invoices.<//>`}
    ${services.length ? html`<div class="offers">${services.map((s) => html`<article class="offer" key=${s.id}><small>${SERVICE_KINDS[s.kind]}</small><h2>${s.name}</h2><p>${s.description}</p>${s.price !== null && html`<p class="price">${priceOf(kid.centre, s)}</p>`}${can_order && html`<div class="actions"><button class="primary" aria-label=${'Order ' + s.name} onClick=${() => setPick(s)}>Order</button></div>`}</article>`)}</div>` : html`<${Panel}><${Empty}>The centre has no extra services yet.<//><//>`}
    ${pick && html`<${FormModal} title=${pick.name} submit="Send order" onClose=${() => { setPick(null); data.reload(); }} onSubmit=${async (v) => { await db.rpc('parent_order', { p_child: kid.id, p_service: pick.id, p_day: v.day, p_note: v.note }); return 'Sent. The centre will confirm.'; }}>
      <p>${pick.description}</p><${Field} label="Day" name="day" type="date" min=${pick.first_day} max=${addDays(dayIn(tz), 90)} value=${pick.first_day} required /><${Field} label="Anything we should know" name="note" type="area" rows="2" maxlength="500" />
      <${Notice}><b>${priceOf(kid.centre, pick)}.</b> ${pick.price ? 'Nothing is charged until the centre confirms. It then goes on your next invoice.' : ''}<//><//>`}`}<//>`;
}

export function Passes({ kid, tz }) {
  const { toast } = useApp(), [adding, setAdding] = useState(false), [made, setMade] = useState(null), today = dayIn(tz);
  const data = useLoad(() => db.rpc('parent_passes', { p_child: kid.id }), []);
  const cancel = async (p) => { if (!confirm(`Cancel the pass for ${p.person}?`)) return; try { await db.rpc('parent_cancel_pass', { p_id: p.id }); toast('Cancelled. The code no longer works.'); } catch (e) { toast(e.message); } data.reload(); };
  const words = made && `Pikadon pickup pass. ${made.person}, you are collecting ${kid.name} on ${showDay(made.day)}. Code: ${made.code}. Bring your photo ID.`;
  const share = async () => { try { if (navigator.share) await navigator.share({ text: words }); else { await navigator.clipboard.writeText(words); toast('Copied. Paste it in a message to them.'); } } catch (e) { if (e.name !== 'AbortError') toast('Could not share. Write the code down.'); } };
  const state = (p) => p.used_at ? ['Used', 'good'] : p.cancelled ? ['Cancelled', ''] : p.locked ? ['Locked, too many wrong codes', 'bad'] : p.day < today ? ['Expired', ''] : ['Ready', 'info'];
  return html`<${Loaded} of=${data}>${({ passes, can_issue }) => html`<${Panel} title="Someone else collecting?" actions=${can_issue && html`<button class="primary" onClick=${() => setAdding(true)}>Make a pass</button>`}>
      <p class="lead">Give a person you trust a one-time code. It works for one named person, on one day, once. Staff still check their photo ID.</p>${!can_issue && html`<${Notice}>Please call the centre to arrange a pickup by someone else.<//>`}<//>
    <${Panel} title="Passes" flush>${passes.length ? html`<ul class="todo">${passes.map((p) => { const [t, tone] = state(p); return html`<li key=${p.id}><span><b>${p.person}</b>, ${showDay(p.day, { weekday: 'short', day: 'numeric', month: 'short' })}<br /><small>Made by ${p.by}</small></span><span class="actions"><${Badge} tone=${tone}>${t}<//>${t === 'Ready' && html`<button onClick=${() => cancel(p)}>Cancel</button>`}</span></li>`; })}</ul>` : html`<${Empty}>No passes yet.<//>`}<//>
    ${adding && html`<${FormModal} title="Make a pickup pass" submit="Make pass" onClose=${() => { setAdding(false); data.reload(); }} onSubmit=${async (v) => { setMade({ ...v, code: await db.rpc('parent_issue_pass', { p_child: kid.id, p_person: v.person, p_phone: v.phone, p_day: v.day }) }); }}>
      <${Field} label="Full name, as on their ID" name="person" required minlength="3" maxlength="120" /><${Field} label="Their phone" name="phone" type="tel" required /><${Field} label="Day" name="day" type="date" min=${today} max=${addDays(today, 30)} value=${today} required /><//>`}
    ${made && !adding && html`<${Modal} title="Pickup pass" onClose=${() => setMade(null)}><div class="modal-body pass"><p>${made.person} collects <b>${kid.name}</b> on ${showDay(made.day)}</p><p class="code" aria-label=${made.code.split('').join(' ')}>${made.code.slice(0, 3)} ${made.code.slice(3)}</p><p class="muted">Share it now. For safety this code is not shown again.</p></div><div class="modal-foot"><button onClick=${() => setMade(null)}>Done</button><button class="primary" onClick=${share}>Share code</button></div><//>`}`}<//>`;
}

// ── Rhythms: sleep and appetite over two weeks ──
const hm = (n) => (n >= 60 ? `${Math.floor(n / 60)} h ${n % 60 ? `${n % 60} min` : ''}`.trim() : `${n} min`);
const mean = (list) => Math.round(list.reduce((t, n) => t + n, 0) / list.length);
function Bars({ title, headline, rows, value, text, max, tone, today }) {
  const [on, setOn] = useState(null), top = Math.max(max, ...rows.map((r) => value(r) || 0));
  const shown = on === null ? null : rows[on];
  return html`<figure class="bars"><figcaption><h3>${title}</h3><p>${shown ? html`<b>${text(shown)}</b> ${showDay(shown.day, { weekday: 'long', day: 'numeric', month: 'short' })}${shown.day === today ? ', so far' : ''}` : headline}</p></figcaption>
    <div class="plot" onMouseLeave=${() => setOn(null)}>${rows.map((r, i) => html`<div key=${r.day} class=${'col' + (on === i ? ' on' : '')} onMouseEnter=${() => setOn(i)} onClick=${() => setOn(i)}><span class=${'bar ' + tone} style=${{ height: `${((value(r) || 0) / top) * 100}%` }}></span></div>`)}</div>
    <div class="axis" aria-hidden="true">${rows.map((r) => html`<span key=${r.day}>${showDay(r.day, { weekday: 'narrow' })}</span>`)}</div></figure>`;
}
export function Rhythm({ load, id, tz }) {
  const data = useLoad(load, [id]), today = dayIn(tz);
  return html`<${Panel} title="Rhythms, last two weeks"><${Loaded} of=${data}>${(rows) => {
    const past = rows.filter((r) => r.day < today), ate = rows.filter((r) => r.appetite !== null);
    if (past.length < 2) return html`<${Empty}>This fills in after a few days at the centre.<//>`;
    return html`<div class="cols"><${Bars} title="Sleep" tone="sleep" rows=${rows} today=${today} value=${(r) => r.sleep} max=${60} text=${(r) => (r.sleep ? hm(r.sleep) : 'No sleep recorded')} headline=${html`About <b>${hm(mean(past.map((r) => r.sleep)))}</b> a day`} />
      <${Bars} title="Meals eaten" tone="food" rows=${rows} today=${today} value=${(r) => r.appetite} max=${100} text=${(r) => (r.appetite === null ? 'No meal recorded' : `${Math.round(r.appetite)}% of the food`)} headline=${ate.length ? html`About <b>${mean(ate.map((r) => +r.appetite))}%</b> of the food` : 'No meals recorded'} /></div>
      <details><summary>See the numbers</summary><table><thead><tr><th>Day</th><th>Sleep</th><th>Eaten</th></tr></thead><tbody>${[...rows].reverse().map((r) => html`<tr key=${r.day}><td>${showDay(r.day, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>${hm(r.sleep)}</td><td>${r.appetite === null ? 'None recorded' : Math.round(r.appetite) + '%'}</td></tr>`)}</tbody></table></details>`;
  }}<//><//>`;
}

// ── Keepsake: a book to print, from what the teachers already recorded ──
export function Keepsake({ kid, onClose }) {
  const data = useLoad(async () => { const [k, photos, steps] = await Promise.all([db.rpc('parent_keepsake', { p_child: kid.id }), db.rpc('parent_photos', { p_child: kid.id }), db.rpc('parent_milestones', { p_child: kid.id })]); return { k, photos, steps }; }, []);
  return html`<${Modal} title=${`${kid.name}'s book`} onClose=${onClose}><div class="modal-body paper book"><${Loaded} of=${data}>${({ k, photos, steps }) => html`
      <div class="cover-page"><${Logo} /><h1>${kid.name}</h1><p>${k.since ? `At Pikadon since ${showDay(k.since, { month: 'long', year: 'numeric' })}` : 'The story starts soon'}</p></div>
      <div class="counts"><div><b>${k.days}</b>days together</div><div><b>${k.meals}</b>meals shared</div><div><b>${k.naps}</b>naps</div><div><b>${steps.filter((s) => s.status === 'achieved').length}</b>new skills</div></div>
      ${photos.length > 0 && html`<h2>Pictures</h2><div class="photos">${photos.map((p) => html`<figure key=${p.id}><${Photo} id=${p.id} alt=${p.caption || 'Photo of ' + kid.name} /><figcaption>${p.caption}<small>${showDay(p.day)}</small></figcaption></figure>`)}</div>`}
      ${steps.length > 0 && html`<h2>Things I learned</h2>${steps.map((s) => html`<div class="entry" key=${s.id}><b>${s.skill}</b><p>${s.evidence}</p><small>${showDay(s.observed_on)}</small></div>`)}`}
      ${k.moments.length > 0 && html`<h2>Moments</h2>${k.moments.map((m) => html`<div class="entry" key=${m.day}><p>${m.text}</p><small>${m.by}, ${showDay(m.day)}</small></div>`)}`}`}<//></div>
    <div class="modal-foot"><button onClick=${onClose}>Close</button><button class="primary" onClick=${() => print()}>Print or save as PDF</button></div><//>`;
}
