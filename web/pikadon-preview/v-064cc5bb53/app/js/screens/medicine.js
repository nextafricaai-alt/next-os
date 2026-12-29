import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Badge, Empty, Notice, Allergies, Field, FormModal, nameOf, showDay, showAt, timeIn, dayIn, orNull } from '../ui.js';
import { db } from '../db.js';
import { useDay, medicineDue, needsSigning, disputed } from '../day.js';
import { atTime } from './log.js';
import { Choice } from './register.js';

export const ROUTES = [['mouth', 'By mouth'], ['inhaler', 'Inhaler'], ['eye', 'Eye drops'], ['ear', 'Ear drops'], ['skin', 'On the skin'], ['injection', 'Injection'], ['other', 'Other']];
const routeText = (r) => ROUTES.find(([k]) => k === r)[1].toLowerCase();
const hm = (t) => (t || '').slice(0, 5);
const early = (slot, now) => (slot.slice(0, 2) - now.slice(0, 2)) * 60 + (slot.slice(3, 5) - now.slice(3, 5)) > 60;
export const plan = (m) => m.times.length ? `Every day at ${m.times.map(hm).join(', ')}${m.min_hours_between ? `, at least ${m.min_hours_between} hours apart` : ''}`
  : `Only when needed: ${m.when_needed}. At least ${m.min_hours_between} hours apart, at most ${m.max_per_day} a day`;

export function Medicine() {
  const { centre, me, isManager, memberName } = useApp();
  const day = useDay(centre);
  const [modal, setModal] = useState(null);
  const close = () => { setModal(null); day.reload(); };
  const tz = centre.timezone;
  return html`<${Loaded} of=${day}>${({ day: date, list, doses, unsettled }) => {
    const now = timeIn(tz, new Date());
    const kid = (id) => list.find((c) => c.id === id);
    const due = medicineDue(list, now);
    const asNeeded = list.flatMap((c) => c.medicines.filter((m) => !m.times.length).map((m) => ({ c, m })));
    const mine = unsettled.filter((d) => needsSigning(d) && d.witness_id === me.id);
    const others = unsettled.filter((d) => !mine.includes(d));
    const today = doses.filter((d) => d.day === date);
    const child = (c) => html`<a class="name" href=${'#/children/' + c.id}>${nameOf(c)}</a> <${Allergies} list=${c.allergies} />`;
    const doseName = (d) => { const m = d.medicine; return html`<b>${kid(d.child_id) ? nameOf(kid(d.child_id)) : 'A child'}</b>, ${m ? m.name : 'medicine'} ${d.dose} at ${showAt(tz, d.at)}`; };
    return html`<${Page} title="Medicine" sub="One person gives it. A second person watches and signs from their own login.">
      ${mine.length > 0 && html`<${Panel} title="Waiting for your signature" flush><ul class="todo">${mine.map((d) => html`<li key=${d.id}><span>${doseName(d)}. Given by ${memberName(d.given_by)}.</span><button class="primary" onClick=${() => setModal({ type: 'sign', d })}>Sign as witness</button></li>`)}</ul><//>`}
      ${others.length > 0 && html`<${Panel} title="Not signed or disputed" flush><ul class="todo">${others.map((d) => html`<li key=${d.id}><span>${doseName(d)}. ${disputed(d) ? html`<${Badge} tone="bad">Disputed<//> ${memberName(d.witness_id)}: ${d.witness_note}` : `Waiting for ${memberName(d.witness_id)} to sign.`}</span>
        ${isManager && d.given_by !== me.id && html`<button onClick=${() => setModal({ type: 'review', d })}>Review</button>`}</li>`)}</ul><//>`}
      <${Panel} title="Planned for today" flush>${due.length ? html`<table class="cards"><thead><tr><th>Time</th><th>Child</th><th>Medicine</th><th></th></tr></thead><tbody>${due.map(({ c, m, slot, late, refused }) => html`<tr key=${m.id + slot}>
          <td><b>${hm(slot)}</b> ${late && html`<${Badge} tone="bad">Late<//>`}${refused && html`<${Badge} tone="warn">Refused<//>`}</td><td>${child(c)}</td><td>${m.name}, <b>${m.dose}</b><small>${routeText(m.route)}. ${m.instructions || ''}</small></td>
          <td class="right">${c.state === 'in' ? html`<button class=${early(slot, now) ? '' : 'primary'} onClick=${() => setModal({ type: 'dose', c, m, slot })}>${refused ? 'Try again' : 'Record dose'}</button>` : html`<span class="muted">Not in the building</span>`}</td></tr>`)}</tbody></table>` : html`<${Empty}>No planned doses left today.<//>`}<//>
      <${Panel} title="Only when needed" flush>${asNeeded.length ? html`<table class="cards"><thead><tr><th>Child</th><th>Medicine</th><th>When</th><th></th></tr></thead><tbody>${asNeeded.map(({ c, m }) => { const last = c.doses.filter((d) => d.medication_id === m.id && d.outcome === 'given').pop(); return html`<tr key=${m.id}>
          <td>${child(c)}</td><td>${m.name}, <b>${m.dose}</b><small>${routeText(m.route)}. ${m.instructions || ''}</small></td><td>${plan(m)}<small>${last ? `Last given ${showAt(tz, last.at)}` : 'Not given today or yesterday'}</small></td>
          <td class="right">${c.state === 'in' ? html`<button onClick=${() => setModal({ type: 'dose', c, m })}>Record dose</button>` : html`<span class="muted">Not in the building</span>`}</td></tr>`; })}</tbody></table>` : html`<${Empty}>No medicines of this kind.<//>`}<//>
      <${Panel} title="Recorded today" flush>${today.length ? html`<${Doses} doses=${today} kid=${kid} onVoid=${isManager && ((d) => setModal({ type: 'void', d }))} />` : html`<${Empty}>Nothing recorded yet. ${isManager ? 'Add a medicine from the child\'s file, under Medicine.' : ''}<//>`}<//>
      ${modal?.type === 'dose' && html`<${DoseForm} child=${modal.c} medicine=${modal.m} slot=${modal.slot} day=${date} onClose=${close} />`}
      ${modal?.type === 'sign' && html`<${FormModal} title="Sign as witness" submit="Sign" onClose=${close} onSubmit=${async (v) => { await db.rpc('witness_dose', { p_id: modal.d.id, p_agree: v.saw === 'yes', p_note: v.note }); return v.saw === 'yes' ? 'Signed.' : 'Saved. Tell a manager now.'; }}>
        <p>${doseName(modal.d)}. Given by ${memberName(modal.d.given_by)}.</p><${Choice} legend="Did you see this dose given, as written here?" name="saw" required options=${[['yes', 'Yes, I saw it'], ['no', 'No, something was different']]} />
        <${Field} label="Note" name="note" type="area" rows="2" hint="Needed if something was different." /><//>`}
      ${modal?.type === 'review' && html`<${FormModal} title="Review dose" submit="Save review" onClose=${close} onSubmit=${async (v) => { await db.rpc('resolve_dose', { p_id: modal.d.id, p_note: v.note }); return 'Review saved.'; }}>
        <p>${doseName(modal.d)}. Speak to both staff first. If the dose may have been wrong, call the parent and report an incident.</p><${Field} label="What did you find?" name="note" type="area" required /><//>`}
      ${modal?.type === 'void' && html`<${VoidDose} dose=${modal.d} onClose=${close} />`}<//>`;
  }}<//>`;
}

const VoidDose = ({ dose, onClose }) => html`<${FormModal} title="Remove dose record" submit="Remove" danger onClose=${onClose} onSubmit=${async (v) => { await db.rpc('void_dose', { p_id: dose.id, p_reason: v.reason }); return 'Removed.'; }}>
  <${Notice} tone="warn">Only do this if the dose was not given to this child. Pikadon will then allow another dose.<//><${Field} label="Reason" name="reason" required /><//>`;

export function Doses({ doses, kid, onVoid }) {
  const { centre, memberName } = useApp();
  const tz = centre.timezone;
  return html`<table class="cards"><thead><tr><th>When</th>${kid && html`<th>Child</th>`}<th>Medicine</th><th>Result</th><th>Staff</th><th></th></tr></thead><tbody>${doses.map((d) => html`<tr key=${d.id}><td class="nowrap">${showAt(tz, d.at)}</td>${kid && html`<td>${nameOf(kid(d.child_id)) || 'No longer enrolled'}</td>`}
    <td>${d.medicine?.name || 'Medicine'} ${d.dose || ''}</td><td>${d.voided_at ? html`<${Badge}>Removed<//><small>${d.void_reason}</small>` : d.outcome === 'given' ? html`<${Badge} tone="good">Given<//>` : html`<${Badge} tone="warn">${d.outcome === 'refused' ? 'Refused' : 'Missed'}<//>`}${d.note && html`<small>${d.note}</small>`}</td>
    <td>${memberName(d.given_by)}${d.witness_id && html`<small>${needsSigning(d) ? `${memberName(d.witness_id)} has not signed` : d.witnessed_at ? `${memberName(d.witness_id)} ${d.witness_agrees ? 'signed' : 'disagreed: ' + d.witness_note}` : ''}</small>`}${d.resolved_at && html`<small>Reviewed by ${memberName(d.resolved_by)}: ${d.resolve_note}</small>`}</td>
    <td class="right">${onVoid && !d.voided_at && html`<button onClick=${() => onVoid(d)}>Remove</button>`}</td></tr>`)}</tbody></table>`;
}

function DoseForm({ child, medicine: m, slot, day, onClose }) {
  const { centre, me, members } = useApp();
  const tz = centre.timezone;
  const [what, setWhat] = useState('given');
  const witnesses = members.filter((p) => p.active && p.user_id && p.id !== me.id && (!p.centre_id || p.centre_id === centre.id));
  const given = what === 'given';
  return html`<${FormModal} title=${`${m.name} for ${nameOf(child)}`} submit=${given ? 'Record as given' : 'Save'} onClose=${onClose} onSubmit=${async (v) => {
      await db.rpc('record_dose', { p_medication: m.id, p_outcome: v.what, p_slot: slot || null, p_at: atTime(tz, day, v.at), p_witness: given ? orNull(v.witness) : null, p_checked: !!v.checked, p_note: v.note });
      return given ? 'Recorded. Your witness must now sign from their own login.' : 'Saved. Tell the parent today.';
    }}>
    <${Allergies} list=${child.allergies} />
    <dl class="facts"><dt>Dose</dt><dd><b>${m.dose}</b>, ${routeText(m.route)}</dd><dt>For</dt><dd>${m.reason}</dd><dt>When</dt><dd>${slot ? `Planned for ${hm(slot)}` : plan(m)}</dd>${m.instructions && html`<dt>Instructions</dt><dd>${m.instructions}</dd>`}${m.storage && html`<dt>Kept in</dt><dd>${m.storage}</dd>`}<dt>Parent permission</dt><dd>${m.permission_by_name}, until ${showDay(m.ends_on)}</dd></dl>
    ${child.visit?.arrival_note && html`<${Notice} tone="warn"><b>Parent said this morning:</b> ${child.visit.arrival_note}<//>`}
    <fieldset><legend>What happened?</legend><div class="choices">${[['given', 'Given'], ['refused', 'Child refused'], ...(slot ? [['missed', 'Missed']] : [])].map(([k, t]) => html`<label key=${k}><input type="radio" name="what" value=${k} checked=${what === k} onChange=${() => setWhat(k)} />${t}</label>`)}</div></fieldset>
    <${Field} label="Time" name="at" type="time" value=${timeIn(tz, new Date())} required />
    ${given && html`${witnesses.length ? html`<${Field} label="Who watched?" name="witness" type="select" required options=${[['', 'Choose a second staff member'], ...witnesses.map((p) => [p.id, p.full_name])]} />` : html`<${Notice} tone="bad">Nobody else at this centre has a login, so there is no witness.<//>`}
      <${Field} type="check" name="checked" required label="We both checked the child, medicine, dose, time and label" hint="And that no dose was given at home too recently." />`}
    <${Field} label=${given ? 'Note' : 'Why?'} name="note" type="area" rows="2" required=${!given} /><//>`;
}

// The Medicine section of a child's file.
export function ChildMedicine({ child, contacts, allergies, tz }) {
  const { isManager } = useApp();
  const today = dayIn(tz);
  const [modal, setModal] = useState(null);
  const data = useLoad(async () => {
    const f = [['child_id', 'eq', child.id]];
    const [meds, doses] = await Promise.all([db.select('medications', { filters: f, order: 'added_at', desc: true }), db.select('medication_doses', { filters: f, order: 'at', desc: true, limit: 100 })]);
    return { meds, doses: doses.map((d) => ({ ...d, medicine: meds.find((m) => m.id === d.medication_id) })) };
  }, [child.id]);
  const close = () => { setModal(null); data.reload(); };
  const state = (m) => m.stopped_at ? ['Stopped', ''] : m.ends_on < today ? ['Ended', ''] : m.starts_on > today ? ['Not started', 'info'] : ['Current', 'good'];
  return html`<${Loaded} of=${data}>${({ meds, doses }) => html`
    <${Panel} title="Medicines" flush actions=${isManager && html`<button class="primary" onClick=${() => setModal({ type: 'add' })}>Add medicine</button>`}>${meds.length ? html`<table class="cards"><thead><tr><th>Medicine</th><th>When</th><th>Permission</th><th></th></tr></thead><tbody>${meds.map((m) => { const [t, tone] = state(m); return html`<tr key=${m.id}>
        <td><span class="name">${m.name}</span> <${Badge} tone=${tone}>${t}<//><small>${m.dose}, ${routeText(m.route)}. ${m.reason}</small>${m.stop_reason && html`<small>Stopped: ${m.stop_reason}</small>`}</td><td>${plan(m)}<small>${showDay(m.starts_on)} to ${showDay(m.ends_on)}</small></td>
        <td>${m.permission_by_name}<small>Signed ${showDay(m.permission_signed_on)}</small></td><td class="right">${isManager && !m.stopped_at && m.ends_on >= today && html`<button onClick=${() => setModal({ type: 'stop', m })}>Stop</button>`}</td></tr>`; })}</tbody></table>` : html`<${Empty}>No medicines.<//>`}<//>
    <${Panel} title="Latest doses" flush>${doses.length ? html`<${Doses} doses=${doses} onVoid=${isManager && ((d) => setModal({ type: 'void', d }))} />` : html`<${Empty}>No doses recorded.<//>`}<//>
    ${modal?.type === 'add' && html`<${AddMedicine} child=${child} contacts=${contacts} allergies=${allergies} today=${today} onClose=${close} />`}
    ${modal?.type === 'void' && html`<${VoidDose} dose=${modal.d} onClose=${close} />`}
    ${modal?.type === 'stop' && html`<${FormModal} title=${'Stop ' + modal.m.name} submit="Stop medicine" danger onClose=${close} onSubmit=${async (v) => { await db.rpc('stop_medication', { p_id: modal.m.id, p_reason: v.reason }); return 'Stopped.'; }}><p>No more doses can be recorded. For a new dose or time, stop this one and add it again with a new form.</p><${Field} label="Reason" name="reason" required /><//>`}`}<//>`;
}

function AddMedicine({ child, contacts, allergies, today, onClose }) {
  const [kind, setKind] = useState('planned');
  const parents = contacts.filter((k) => k.is_guardian && k.collection !== 'blocked');
  return html`<${FormModal} title=${'Add medicine for ' + nameOf(child)} submit="Add medicine" onClose=${onClose} onSubmit=${async (v) => {
      const planned = v.kind === 'planned';
      await db.rpc('add_medication', { p_child: child.id, p_name: v.name, p_dose: v.dose, p_route: v.route, p_reason: v.why, p_starts: v.starts, p_ends: v.ends, p_permission_contact: orNull(v.parent), p_signed_on: v.signed, p_form_seen: v.form,
        p_times: planned ? [v.t1, v.t2, v.t3, v.t4].filter(Boolean) : [], p_when_needed: planned ? null : v.signs, p_min_hours: v.gap ? Number(v.gap) : null, p_max_per_day: planned ? null : Number(v.max), p_storage: v.storage, p_instructions: v.how });
      return 'Medicine added.';
    }}>${allergies.length > 0 && html`<${Notice} tone="bad"><b>Check against allergies:</b> ${allergies.map((a) => `${a.allergen} (${a.severity})`).join(', ')}<//>`}
    <p class="muted">Copy this from the label and the signed form.</p><div class="form">
    <${Field} label="Medicine" name="name" required /><${Field} label="Dose" name="dose" required hint="For example: 5 ml, 1 tablet, 2 puffs." />
    <${Field} label="How it is given" name="route" type="select" options=${ROUTES} /><${Field} label="What it is for" name="why" required />
    <fieldset class="wide"><legend>When</legend><div class="choices">${[['planned', 'At set times'], ['needed', 'Only when needed']].map(([k, t]) => html`<label key=${k}><input type="radio" name="kind" value=${k} checked=${kind === k} onChange=${() => setKind(k)} />${t}</label>`)}</div></fieldset>
    ${kind === 'planned' ? [1, 2, 3, 4].map((n) => html`<${Field} key=${'t' + n} label=${'Time ' + n} name=${'t' + n} type="time" required=${n === 1} />`).concat(html`<${Field} key="pgap" label="Fewest hours between doses" name="gap" type="number" min="0.5" max="24" step="0.5" wide hint="From the label. Needed if there is more than one time, so a late dose is never followed too soon by the next." />`) : html`<${Field} key="signs" label="Signs that it is needed" name="signs" required wide /><${Field} key="gap" label="Hours between doses" name="gap" type="number" min="0.5" max="48" step="0.5" required /><${Field} key="max" label="Most doses in a day" name="max" type="number" min="1" max="24" required />`}
    <${Field} label="First day" name="starts" type="date" value=${today} required /><${Field} label="Last day" name="ends" type="date" min=${today} required />
    <${Field} label="Where it is kept" name="storage" /><${Field} label="Instructions" name="how" hint="For example: with food." />
    ${parents.length ? html`<${Field} label="Parent or guardian who signed" name="parent" type="select" required options=${parents.map((k) => [k.id, `${k.full_name} (${k.relationship})`])} />` : html`<${Notice} tone="bad">Add a parent or guardian to the file first.<//>`}
    <${Field} label="Date signed" name="signed" type="date" max=${today} value=${today} required />
    <${Field} type="check" name="form" required wide label="I have the signed form, and it matches the label" /></div><//>`;
}
