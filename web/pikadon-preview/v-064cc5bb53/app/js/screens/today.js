import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Badge, Empty, Phone, nameOf, showDay, showAt, timeIn, dayIn, addDays } from '../ui.js';
import { db } from '../db.js';
import { useDay, asleep, medicineDue, needsSigning, disputed } from '../day.js';
import { AbsenceForm, CorrectForm } from './register.js';
import { loadMoney } from './money.js';
import { Clock } from './staff.js';
import { loadOps } from './operations.js';
import { EarlySigns } from './premium.js';

export function Today() {
  const { centre, rooms, isManager, memberName, me } = useApp();
  const day = useDay(centre);
  const incidents = useLoad(() => db.select('incidents', { filters: [['centre_id', 'eq', centre.id], ['closed_at', 'is_null']], order: 'occurred_at' }), [centre.id]);
  const money = useLoad(async () => (isManager ? (await loadMoney(centre)).families.filter((f) => f.remind).length : 0), [centre.id]);
  const talk = useLoad(async () => { const at = ['centre_id', 'eq', centre.id]; const [unread, sent, concerns] = await Promise.all([db.select('messages', { filters: [at, ['member_id', 'is_null'], ['read_at', 'is_null']] }), db.select('daily_updates', { filters: [at, ['day', 'eq', dayIn(centre.timezone)]] }), db.select('concerns', { filters: [at, ['parent_told_on', 'is_null']] })]); return { unread: unread.length, sent: sent.map((u) => u.child_id), concerns }; }, [centre.id]);
  const team = useLoad(() => db.rpc('staff_now', { p_centre: centre.id }), [centre.id]);
  const ops = useLoad(async () => { const at = ['centre_id', 'eq', centre.id]; const [o, leave, spend, papers] = await Promise.all([loadOps(centre), isManager ? db.select('leave_requests', { filters: [at, ['status', 'eq', 'pending']] }) : [], isManager ? db.select('expenses', { filters: [at, ['status', 'eq', 'requested']] }) : [], isManager ? db.select('compliance_items', { filters: [at, ['active', 'eq', true], ['expires_on', 'lte', addDays(dayIn(centre.timezone), 60)]], order: 'expires_on' }) : []]); return { ...o, leave, spend, papers }; }, [centre.id]);
  const orders = useLoad(async () => (isManager ? (await db.select('service_bookings', { filters: [['centre_id', 'eq', centre.id], ['status', 'eq', 'requested']] })).length : 0), [centre.id]);
  const [modal, setModal] = useState(null);
  const close = () => { setModal(null); day.reload(); };
  const tz = centre.timezone, now = timeIn(tz, new Date());

  return html`<${Loaded} of=${day}>${({ day: date, list, absences, unsettled }) => {
    const count = (s) => list.filter((c) => c.state === s).length;
    const due = list.filter((c) => c.state === 'due');
    const lateCheck = now >= centre.absence_followup_at.slice(0, 5);
    const still = now > centre.closes_at.slice(0, 5) ? list.filter((c) => c.state === 'in') : [];
    const spread = outbreaks(list, absences, rooms);
    const link = html`<a href="#/medicine">Open medicine</a>`;
    const todo = [
      ...unsettled.filter(disputed).map((d) => html`<li key=${'d' + d.id}><span><b>Disputed dose</b> of ${d.medicine?.name || 'medicine'}, ${showAt(tz, d.at)}. A manager must review it.</span>${link}</li>`),
      ...medicineDue(list, now).filter((x) => x.late && x.c.state === 'in').map(({ c, m, slot }) => html`<li key=${m.id + slot}><span><b>${nameOf(c)}</b> has not had ${m.name}, due at ${slot.slice(0, 5)}.</span>${link}</li>`),
      ...unsettled.filter(needsSigning).map((d) => html`<li key=${'w' + d.id}><span><b>${memberName(d.witness_id)}</b> has not signed as witness for ${d.medicine?.name || 'medicine'}, ${showAt(tz, d.at)}.</span>${link}</li>`),
      ...list.filter((c) => c.stale).map((c) => html`<li key=${'s' + c.id}><span><b>${nameOf(c)}</b> was never signed out on ${showDay(c.stale.day)}. Confirm they went home.</span>
        ${isManager ? html`<button onClick=${() => setModal({ type: 'fix', c, visit: c.stale })}>Correct record</button>` : html`<${Badge}>Tell a manager<//>`}</li>`),
      ...still.map((c) => html`<li key=${'p' + c.id}><span><b>${nameOf(c)}</b> is still here after closing. ${callList(c)}</span><a href="#/register">Open register</a></li>`),
      ...spread.map((s) => html`<li key=${'o' + s.key}><span><b>${s.n} children in ${s.room}</b> reported "${s.symptom}" within 48 hours. Tell the room's parents and step up cleaning.</span></li>`),
      ...(lateCheck ? due.map((c) => html`<li key=${'a' + c.id}><span><b>${nameOf(c)}</b> has not arrived and nobody has said why. ${callList(c)}</span>
        <button onClick=${() => setModal({ type: 'absence', c })}>Record absence</button></li>`) : []),
      ...(incidents.data || []).filter((i) => i.child_id && !i.parent_informed_at && i.type !== 'safeguarding').map((i) => html`<li key=${i.id}><span><b>${i.ref}</b>: the parent has not been informed yet (${showAt(tz, i.occurred_at)}).</span><a href="#/incidents">Open incident</a></li>`),
      ...(talk.data?.unread ? [html`<li key="msg"><span><b>${talk.data.unread} new message${talk.data.unread > 1 ? 's' : ''}</b> from parents.</span><a href="#/parents/messages">Open messages</a></li>`] : []),
      ...(talk.data && now >= '16:15' && list.some((c) => c.visit && !talk.data.sent.includes(c.id)) ? [html`<li key="upd"><span><b>${list.filter((c) => c.visit && !talk.data.sent.includes(c.id)).length} daily updates</b> not sent yet.</span><a href="#/parents/updates">Open updates</a></li>`] : []),
      ...(isManager && talk.data ? talk.data.concerns.map((x) => html`<li key=${x.id}><span><b>Development concern</b> about ${nameOf(list.find((c) => c.id === x.child_id)) || 'a child'}. Talk to the parent.</span><a href=${`#/children/${x.child_id}/milestones`}>Open</a></li>`) : []),
      ...(ops.data ? opsTodo(ops.data, now, me, isManager) : []),
      ...(orders.data ? [html`<li key="or"><span><b>${orders.data} service order${orders.data > 1 ? 's' : ''}</b> waiting for an answer.</span><a href="#/services">Open services</a></li>`] : []),
      ...(money.data ? [html`<li key="money"><span><b>${money.data} ${money.data > 1 ? 'families are' : 'family is'}</b> due a payment reminder.</span><a href="#/money">Open money</a></li>`] : []),
    ];
    return html`<${Page} hero title=${`${now < '12:00' ? 'Good morning' : now < '17:00' ? 'Good afternoon' : 'Good evening'}, ${me.full_name.split(' ')[0]}`} extra=${html`<${Clock} onChange=${team.reload} />`} sub=${`${showDay(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}. Open ${centre.opens_at.slice(0, 5)} to ${centre.closes_at.slice(0, 5)}.`}
        actions=${html`<button class="primary" onClick=${() => { location.hash = "#/register"; }}>Sign in or out</button>`}>
      <div class="stats">
        <div><b>${count('in')}</b><span>In the building</span></div><div><b>${due.length}</b><span>Not arrived</span></div>
        <div><b>${count('left')}</b><span>Gone home</span></div><div><b>${count('absent')}</b><span>Absent</span></div>
        <div><b>${list.filter((c) => c.state === 'in' && asleep(c)).length}</b><span>Asleep</span></div></div>
      <${Panel} title="Needs attention" flush>${incidents.error && html`<p class="pad muted">Incidents could not be loaded. ${incidents.error.message}</p>`}
        ${todo.length ? html`<ul class="todo">${todo}</ul>` : html`<${Empty}>Nothing needs attention right now.${due.length && !lateCheck ? ` Absences are checked from ${centre.absence_followup_at.slice(0, 5)}.` : ''}<//>`}<//>
      <${EarlySigns} list=${list} />
      <${Panel} title="Rooms" flush>${rooms.length ? html`<div class="scroll"><table class="cards"><thead><tr><th>Room</th><th>Here now</th><th>Staff here</th><th>Children here</th></tr></thead><tbody>
        ${[...rooms, ...(list.some((c) => !rooms.some((r) => r.id === c.room_id) && c.state === 'in') ? [{ id: null, name: 'Closed room' }] : [])].map((r) => {
          const here = list.filter((c) => c.state === 'in' && (r.id ? c.room_id === r.id : !rooms.some((x) => x.id === c.room_id)));
          const staff = (team.data || []).filter((t) => t.room_id === r.id), need = r.children_per_staff ? Math.ceil(here.length / r.children_per_staff) : 0;
          return html`<tr key=${r.id}><td><span class="name">${r.name}</span></td>
            <td data-l="Here now">${here.length}${r.capacity ? ` of ${r.capacity}` : ''} ${r.capacity && here.length > r.capacity ? html`<${Badge} tone="bad">Over capacity<//>` : ''}</td>
            <td data-l="Staff here">${r.children_per_staff ? html`${staff.length} of ${need} needed ${team.data && staff.length < need ? html`<${Badge} tone="bad">Short<//>` : ''}<small>${staff.map((t) => memberName(t.member_id)).join(', ') || `1 to ${r.children_per_staff}`}</small>` : ''}</td>
            <td>${here.map((c) => html`<span key=${c.id}>${nameOf(c)}${c.allergies.length ? html` <${Badge} tone=${c.allergies.some((a) => a.severity === 'severe') ? 'bad' : 'warn'}>${c.allergies.map((a) => a.allergen).join(', ')}<//>` : ''}<br /></span>`)}</td></tr>`;
        })}</tbody></table></div>` : html`<${Empty}>No rooms yet. ${isManager ? html`<a href="#/settings">Add rooms in Settings</a>.` : 'Ask a manager to add them.'}<//>`}<//>
      ${modal?.type === 'absence' && html`<${AbsenceForm} child=${modal.c} day=${date} onClose=${close} />`}
      ${modal?.type === 'fix' && html`<${CorrectForm} child=${modal.c} visit=${modal.visit} onClose=${close} />`}<//>`;
  }}<//>`;
}

const callList = (c) => {
  const people = [...c.contacts].filter((k) => k.is_guardian || k.is_emergency).sort((a, b) => b.is_guardian - a.is_guardian);
  return people.map((k, i) => html`${i ? ', ' : 'Call '}${k.full_name} <${Phone} n=${k.phone} />`);
};

// Three or more children in one room with the same symptom within 48 hours.
function outbreaks(list, absences, rooms) {
  const seen = {};
  for (const a of absences.filter((x) => x.reason === 'illness' && Date.now() - Date.parse(x.recorded_at) < 48 * 36e5)) {
    const c = list.find((x) => x.id === a.child_id);
    if (c) (seen[c.room_id + '|' + a.symptom] ||= new Set()).add(c.id);
  }
  return Object.entries(seen).filter(([, s]) => s.size >= 3).map(([key, s]) => {
    const [room, symptom] = key.split('|');
    return { key, n: s.size, symptom, room: rooms.find((r) => r.id === room)?.name || 'one room' };
  });
}

function opsTodo(o, now, me, isManager) {
  const go = (tab, text) => html`<a href=${'#/operations/' + tab}>${text}</a>`, left = o.tasks.filter((t) => t.every === 'day' && t.left > 0), drills = o.drillsDue.filter((d) => d.late), names = (l) => l.map((x) => x.name || x.t).join(', ');
  return [
    ...o.checks.filter((c) => !c.ok).map((c) => html`<li key=${c.id}><span><b>Kitchen problem:</b> ${c.note}</span>${go('kitchen', 'Open kitchen')}</li>`),
    ...(now >= '10:00' && !o.checks.some((c) => c.kind === 'allergy') ? [html`<li key="al"><span>The kitchen has not signed today's <b>allergy check</b>.</span>${go('kitchen', 'Open kitchen')}</li>`] : []),
    ...(now >= '16:00' && left.length ? [html`<li key="cl"><span><b>${left.length} cleaning tasks</b> not signed today.</span>${go('cleaning', 'Open cleaning')}</li>`] : []),
    ...(o.papers.length ? [html`<li key="pa"><span><b>Licences and certificates:</b> ${o.papers.map((p) => `${p.title} ${p.expires_on < o.day ? 'expired' : 'expires'} ${showDay(p.expires_on)}`).join(', ')}</span><a href="#/overview/licences">Open licences</a></li>`] : []),
    ...(o.openRepairs.length ? [html`<li key="re"><span><b>${o.openRepairs.length} open repair${o.openRepairs.length > 1 ? 's' : ''}:</b> ${o.openRepairs.map((r) => r.issue).join(', ')}</span>${go('repairs', 'Open repairs')}</li>`] : []),
    ...(isManager && o.low.length ? [html`<li key="st"><span><b>Low stock:</b> ${names(o.low)}</span>${go('stock', 'Open stock')}</li>`] : []),
    ...(isManager && drills.length ? [html`<li key="dr"><span><b>Drills due:</b> ${names(drills)}</span>${go('drills', 'Open drills')}</li>`] : []),
    ...(o.leave.length ? [html`<li key="le"><span><b>${o.leave.length} leave request${o.leave.length > 1 ? 's' : ''}</b> waiting.</span><a href="#/staff/leave">Open leave</a></li>`] : []),
    ...(me.role === 'owner' && o.spend.length ? [html`<li key="sp"><span><b>${o.spend.length} spending request${o.spend.length > 1 ? 's' : ''}</b> waiting for you.</span>${go('spending', 'Open spending')}</li>`] : []),
  ];
}
