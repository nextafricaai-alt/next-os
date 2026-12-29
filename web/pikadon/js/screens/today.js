import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Badge, Empty, Phone, nameOf, showDay, showAt, timeIn, dayIn } from '../ui.js';
import { db } from '../db.js';
import { useDay, asleep, medicineDue, needsSigning, disputed } from '../day.js';
import { AbsenceForm, CorrectForm } from './register.js';

export function Today() {
  const { centre, rooms, isManager, memberName } = useApp();
  const day = useDay(centre);
  const incidents = useLoad(() => db.select('incidents', { filters: [['centre_id', 'eq', centre.id], ['closed_at', 'is_null']], order: 'occurred_at' }), [centre.id]);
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
    ];
    return html`<${Page} title="Today" sub=${`${showDay(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}. Open ${centre.opens_at.slice(0, 5)} to ${centre.closes_at.slice(0, 5)}.`}
        actions=${html`<button class="primary" onClick=${() => { location.hash = "#/register"; }}>Sign in or out</button>`}>
      <div class="stats">
        <div><b>${count('in')}</b><span>In the building</span></div><div><b>${due.length}</b><span>Not arrived</span></div>
        <div><b>${count('left')}</b><span>Gone home</span></div><div><b>${count('absent')}</b><span>Absent</span></div>
        <div><b>${list.filter((c) => c.state === 'in' && asleep(c)).length}</b><span>Asleep</span></div></div>
      <${Panel} title="Needs attention" flush>${incidents.error && html`<p class="pad muted">Incidents could not be loaded. ${incidents.error.message}</p>`}
        ${todo.length ? html`<ul class="todo">${todo}</ul>` : html`<${Empty}>Nothing needs attention right now.${due.length && !lateCheck ? ` Absences are checked from ${centre.absence_followup_at.slice(0, 5)}.` : ''}<//>`}<//>
      <${Panel} title="Rooms" flush>${rooms.length ? html`<div class="scroll"><table class="cards"><thead><tr><th>Room</th><th>Here now</th><th>Staff needed</th><th>Children here</th></tr></thead><tbody>
        ${[...rooms, ...(list.some((c) => !rooms.some((r) => r.id === c.room_id) && c.state === 'in') ? [{ id: null, name: 'Closed room' }] : [])].map((r) => {
          const here = list.filter((c) => c.state === 'in' && (r.id ? c.room_id === r.id : !rooms.some((x) => x.id === c.room_id)));
          return html`<tr key=${r.id}><td><span class="name">${r.name}</span></td>
            <td data-l="Here now">${here.length}${r.capacity ? ` of ${r.capacity}` : ''} ${r.capacity && here.length > r.capacity ? html`<${Badge} tone="bad">Over capacity<//>` : ''}</td>
            <td data-l="Staff needed">${r.children_per_staff ? html`${Math.ceil(here.length / r.children_per_staff)} <span class="muted">(1 to ${r.children_per_staff})</span>` : ''}</td>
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
