import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, Badge, Empty, Notice, Allergies, Field, FormModal, Modal, nameOf, timeIn, toIso } from '../ui.js';
import { db } from '../db.js';
import { useDay, lastOf, asleep, MEALS, ATE, KINDS, entryText } from '../day.js';
import { Choice } from './register.js';

export function Log() {
  const { centre, rooms } = useApp();
  const day = useDay(centre);
  const [room, setRoom] = useState('');
  const [picked, setPicked] = useState([]);
  const [kind, setKind] = useState(null);
  const [open, setOpen] = useState(null);
  const [waking, setWaking] = useState(null);
  const tz = centre.timezone;

  return html`<${Loaded} of=${day}>${({ day: date, list }) => {
    const here = list.filter((c) => c.state === 'in' && (!room || c.room_id === room));
    const chosen = here.filter((c) => picked.includes(c.id));
    const flip = (id) => setPicked((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
    const all = here.length > 0 && chosen.length === here.length;
    const last = (c, k) => { const e = lastOf(c, k); return e ? html`${timeIn(tz, e.at)} <span class="muted">${entryText(e, (t) => timeIn(tz, t))}</span>` : html`<span class="muted">None yet</span>`; };
    return html`<${Page} title="Daily log" sub="Choose the children, then what happened. Record it when it happens.">
      <div class="filters"><select aria-label="Room" value=${room} onChange=${(e) => { setRoom(e.target.value); setPicked([]); }}><option value="">All rooms</option>${rooms.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></div>
      <div class="stick actions">${Object.entries(KINDS).map(([k, t]) => html`<button key=${k} disabled=${!chosen.length} onClick=${() => setKind(k)}>${t}</button>`)}
        <span class="muted" role="status">${chosen.length ? `${chosen.length} chosen` : 'No children chosen'}</span></div>
      <${Panel} flush>${here.length ? html`
        <table class="cards"><thead><tr><th></th><th>Child</th><th>Last meal</th><th>Last nappy</th><th>Sleep</th><th></th></tr></thead><tbody>
        <tr><td class="tick"><input type="checkbox" id="all" checked=${all} onChange=${() => setPicked(all ? [] : here.map((c) => c.id))} /></td><td colspan="5"><label for="all">Choose everyone here (${here.length})</label></td></tr>
        ${here.map((c) => { const nap = asleep(c); return html`<tr key=${c.id} class=${picked.includes(c.id) ? 'picked' : ''}>
          <td class="tick"><input type="checkbox" aria-label=${'Choose ' + nameOf(c)} checked=${picked.includes(c.id)} onChange=${() => flip(c.id)} /></td>
          <td><button class="link name" onClick=${() => setOpen(c.id)}>${nameOf(c)}</button> <${Allergies} list=${c.allergies} /><small>${rooms.find((r) => r.id === c.room_id)?.name || ''}</small></td>
          <td data-l="Meal">${last(c, 'meal')}</td><td data-l="Nappy">${last(c, 'nappy')}</td>
          <td data-l="Sleep">${nap ? html`<${Badge} tone="info">Asleep since ${timeIn(tz, nap.at)}<//>` : last(c, 'nap')}</td>
          <td class="right">${nap && html`<button onClick=${() => setWaking({ c, nap })}>Woke up</button>`}</td></tr>`; })}</tbody></table>`
        : html`<${Empty}>Nobody is signed in${room ? ' in this room' : ''}. <a href="#/register">Open the register</a><//>`}<//>
      ${kind && html`<${EntryForm} kind=${kind} children_=${chosen} day=${date} onClose=${(saved) => { setKind(null); day.reload(); }} onSaved=${() => setPicked([])} />`}
      ${waking && html`<${FormModal} title=${nameOf(waking.c) + ' woke up'} submit="Save" onClose=${() => { setWaking(null); day.reload(); }} onSubmit=${async (v) => {
          await db.rpc('end_nap', { p_id: waking.nap.id, p_at: atTime(tz, date, v.at), p_quality: v.quality || null }); return 'Nap saved.'; }}>
        <${Field} label="Woke at" name="at" type="time" value=${timeIn(tz, new Date())} required />
        <${Choice} legend="Sleep was" name="quality" options=${[['settled', 'Settled'], ['restless', 'Restless']]} /><//>`}
      ${list.some((c) => c.id === open) && html`<${DayModal} child=${list.find((c) => c.id === open)} onChanged=${day.reload} onClose=${() => setOpen(null)} />`}<//>`;
  }}<//>`;
}

// The current minute means "now"; anything else is that time today.
export const atTime = (tz, day, time) => time === timeIn(tz, new Date()) ? new Date().toISOString() : toIso(tz, day, time);

function EntryForm({ kind, children_: kids, day, onClose, onSaved }) {
  const tz = useApp().centre.timezone;
  const allergic = kids.filter((c) => c.allergy_status !== 'none');
  const food = kind === 'meal' || kind === 'bottle';
  return html`<${FormModal} title=${KINDS[kind]} submit=${kids.length > 1 ? `Save for ${kids.length} children` : 'Save'} onClose=${onClose} onSubmit=${async (v) => {
      const d = {};
      for (const k of ['meal', 'ate', 'served', 'state', 'taken_ml', 'offered_ml', 'quality']) if (v[k]) d[k] = v[k];
      if (food && (v.allergy || !allergic.length)) d.allergy_checked = true;
      await db.rpc('log_entries', { p_children: kids.map((c) => c.id), p_kind: kind, p_at: atTime(tz, day, v.at), p_ended_at: v.end ? atTime(tz, day, v.end) : null, p_details: d, p_note: v.note || null });
      onSaved();
      return 'Saved.';
    }}>
    <p><b>${kids.map(nameOf).join(', ')}</b></p>
    ${food && allergic.length > 0 && html`<${Notice} tone="warn"><b>Check the food first</b>
      ${allergic.map((c) => html`<p key=${c.id}>${nameOf(c)}: ${c.allergies.map((a) => `${a.allergen} (${a.severity})`).join(', ') || 'allergies not confirmed'}</p>`)}
      <${Field} type="check" name="allergy" required label="This food is safe for these children" /><//>`}
    <${Field} label=${kind === 'nap' ? 'Fell asleep at' : 'Time'} name="at" type="time" value=${timeIn(tz, new Date())} required />
    ${kind === 'nap' && html`<${Field} label="Woke at" name="end" type="time" hint="Leave empty if still asleep." />`}
    ${kind === 'meal' && html`<${Choice} legend="Meal" name="meal" options=${MEALS} required /><${Choice} legend="How much was eaten" name="ate" options=${ATE} required /><${Field} label="What was served" name="served" />`}
    ${kind === 'bottle' && html`<div class="form"><${Field} label="Offered (ml)" name="offered_ml" type="number" min="0" max="999" /><${Field} label="Taken (ml)" name="taken_ml" type="number" min="0" max="999" required /></div>`}
    ${kind === 'nappy' && html`<${Choice} legend="Result" name="state" options=${[['wet', 'Wet'], ['soiled', 'Soiled'], ['dry', 'Dry']]} required />`}
    ${kind === 'health' && html`<${Notice}>For an injury or anything serious, also report an <a href="#/incidents">incident</a>.<//>`}
    <${Field} label=${{ activity: 'What did you see?', health: 'What did you notice?', character: 'What happened?', note: 'Note' }[kind] || 'Note'} name="note" type="area" required=${['activity', 'health', 'character', 'note'].includes(kind)}
      hint=${kind === 'activity' ? 'Parents see this, so do not name other children. Be specific: "Built a 6-block tower alone", not "played well".' : kind === 'health' || kind === 'note' ? 'Only staff see this.' : undefined} /><//>`;
}

function DayModal({ child, onChanged, onClose }) {
  const { centre, me, isManager, memberName } = useApp();
  const [removing, setRemoving] = useState(null);
  if (removing) return html`<${FormModal} title="Remove entry" submit="Remove" danger onClose=${() => setRemoving(null)} onSubmit=${async (v) => { await db.rpc('void_entry', { p_id: removing.id, p_reason: v.reason }); onChanged(); return 'Entry removed.'; }}>
      <p>${KINDS[removing.kind]}, ${timeIn(centre.timezone, removing.at)}. The original stays in the activity record.</p><${Field} label="Reason" name="reason" required /><//>`;
  return html`<${Modal} title=${nameOf(child) + ', today'} onClose=${onClose}><div class="modal-body">
    <${Allergies} list=${child.allergies} /><${Timeline} entries=${child.entries} visit=${child.visit}
      action=${(e) => (isManager || e.recorded_by === me.id) && html`<button onClick=${() => setRemoving(e)}>Remove</button>`} memberName=${memberName} tz=${centre.timezone} /></div><//>`;
}

export function Timeline({ entries, visit, action, memberName, tz }) {
  const t = (at) => timeIn(tz, at);
  return html`<ul class="todo">
    ${visit && html`<li><span><b>${t(visit.signed_in_at)}</b> Arrived with ${visit.brought_by}${visit.mood ? `, ${visit.mood}` : ''}. ${visit.arrival_note || ''}</span></li>`}
    ${entries.map((e) => html`<li key=${e.id}><span><b>${t(e.at)}</b> ${KINDS[e.kind]}: ${entryText(e, t)}<small> ${memberName(e.recorded_by)}</small></span>${action && action(e)}</li>`)}
    ${visit?.signed_out_at && html`<li><span><b>${t(visit.signed_out_at)}</b> Went home with ${visit.collected_by_name}. ${visit.departure_note || ''}</span></li>`}
    ${!entries.length && html`<${Empty}>No entries.<//>`}</ul>`;
}
