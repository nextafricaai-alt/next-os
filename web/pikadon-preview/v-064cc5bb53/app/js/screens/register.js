import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Allergies, Phone, Field, FormModal, nameOf, timeIn, toIso, showDay } from '../ui.js';
import { db } from '../db.js';
import { Face } from '../brand.js';
import { useDay, REASONS, reasonText } from '../day.js';

const MOODS = [['happy', 'Happy'], ['settled', 'Settled'], ['upset', 'Upset']];

export function Register() {
  const { centre, rooms, isManager } = useApp();
  const day = useDay(centre);
  const [tab, setTab] = useState('due');
  const [room, setRoom] = useState('');
  const [find, setFind] = useState('');
  const [modal, setModal] = useState(null);
  const tz = centre.timezone;
  const close = () => { setModal(null); day.reload(); };

  return html`<${Loaded} of=${day}>${({ day: date, list }) => {
    const inScope = list.filter((c) => (!room || c.room_id === room) && `${c.first_name} ${c.known_as || ''} ${c.last_name}`.toLowerCase().includes(find.toLowerCase()));
    const of = (s) => inScope.filter((c) => c.state === s);
    const rows = of(tab);
    return html`<${Page} title="Register" sub=${showDay(date, { weekday: 'long', day: 'numeric', month: 'long' })}>
      <${Tabs} label="Show" value=${tab} onChange=${setTab} items=${[['due', 'Not arrived', of('due').length], ['in', 'In', of('in').length], ['left', 'Gone home', of('left').length], ['absent', 'Absent', of('absent').length], ['off', 'Not due today', of('off').length]]} />
      <div class="filters"><input type="search" placeholder="Find a child" aria-label="Find a child" value=${find} onInput=${(e) => setFind(e.target.value)} />
        <select aria-label="Room" value=${room} onChange=${(e) => setRoom(e.target.value)}><option value="">All rooms</option>${rooms.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></div>
      <${Panel} flush>${rows.length ? html`<table class="cards"><thead><tr><th>Child</th><th>Room</th><th>${tab === 'absent' ? 'Reason' : 'Times'}</th><th></th></tr></thead><tbody>
        ${rows.map((c) => html`<tr key=${c.id}>
          <td class="who"><${Face} name=${nameOf(c)} /><a class="name" href=${'#/children/' + c.id}>${nameOf(c)}</a> <${Allergies} list=${c.allergies} />
            ${c.returnCheck && html` <${Badge} tone="warn">Return check<//>`}${c.custody_note && html` <${Badge} tone="bad">Custody note<//>`}</td>
          <td>${rooms.find((r) => r.id === c.room_id)?.name || 'Closed room'}</td>
          <td>${tab === 'absent' ? reasonText(c.absence) : c.visit ? html`In ${timeIn(tz, c.visit.signed_in_at)}, ${c.visit.brought_by}${c.visit.signed_out_at ? html`<small>Out ${timeIn(tz, c.visit.signed_out_at)}, ${c.visit.collected_by_name}</small>` : ''}` : ''}</td>
          <td class="right"><div class="actions">
            ${tab === 'in' ? html`<button class="primary" onClick=${() => setModal({ type: 'out', c })}>Sign out</button>` : c.stale
              ? (isManager ? html`<button onClick=${() => setModal({ type: 'fix', c, visit: c.stale })}>Fix ${showDay(c.stale.day, { day: 'numeric', month: 'short' })}</button>` : html`<${Badge} tone="bad">Manager needed<//>`)
              : html`<button class=${tab === 'due' ? 'primary' : ''} onClick=${() => setModal({ type: 'in', c })}>${tab === 'left' ? 'Sign in again' : 'Sign in'}</button>`}
            ${(tab === 'due' || tab === 'absent') && html`<button onClick=${() => setModal({ type: 'absent', c })}>${tab === 'due' ? 'Absent' : 'Change'}</button>`}
            ${(tab === 'in' || tab === 'left') && isManager && html`<button onClick=${() => setModal({ type: 'fix', c, visit: c.visit })}>Correct</button>`}</div></td></tr>`)}</tbody></table>`
        : html`<${Empty}>${list.length ? 'No children here.' : 'No enrolled children yet. Add them under Children.'}<//>`}<//>
      ${modal?.type === 'in' && html`<${SignIn} child=${modal.c} onClose=${close} />`}
      ${modal?.type === 'out' && html`<${SignOut} child=${modal.c} onClose=${close} />`}
      ${modal?.type === 'absent' && html`<${AbsenceForm} child=${modal.c} day=${date} onClose=${close} />`}
      ${modal?.type === 'fix' && html`<${CorrectForm} child=${modal.c} visit=${modal.visit} onClose=${close} />`}<//>`;
  }}<//>`;
}

function SignIn({ child, onClose }) {
  const known = child.contacts.filter((k) => k.collection !== 'blocked');
  const [who, setWho] = useState(known[0]?.full_name || '');
  return html`<${FormModal} title=${'Sign in ' + nameOf(child)} submit="Sign in" onClose=${onClose} onSubmit=${async (v) => {
      await db.rpc('sign_in', { p_child: child.id, p_brought_by: v.who || v.other, p_mood: v.mood || null, p_note: v.note, p_return_checked: !!v.back });
      return `${nameOf(child)} is signed in.`;
    }}>
    ${child.returnCheck && html`<${Notice} tone="warn">${nameOf(child)} was away with <b>${child.returnCheck.symptom || 'an illness'}</b>. They can come back with a doctor's note, or after 24 hours without symptoms and without medicine.
      <${Field} type="check" name="back" required label="I have checked. They can come back." /><//>`}
    <${Field} label="Brought by" name="who" type="select" onChange=${(e) => setWho(e.target.value)} value=${who} options=${[...known.map((k) => [k.full_name, `${k.full_name} (${k.relationship})`]), ['', 'Someone else']]} />
    ${!who && html`<${Field} label="Their name" name="other" required />`}
    <${Choice} legend="Mood on arrival" name="mood" options=${MOODS} />
    <${Field} label="Anything the parent mentioned" name="note" type="area" rows="2" hint="Ask if any medicine was given at home today, and when. Check for fever or marks, and write down what you see." /><//>`;
}

function SignOut({ child, onClose }) {
  const { isManager, centre } = useApp();
  const doses = child.doses.filter((d) => d.day === child.day && d.outcome === 'given');
  const medicine = (d) => child.medicines.find((m) => m.id === d.medication_id)?.name || 'Medicine (now stopped)';
  const allowed = child.contacts.filter((k) => k.collection === 'allowed');
  const blocked = child.contacts.filter((k) => k.collection === 'blocked');
  const [who, setWho] = useState('');
  const passes = useLoad(() => db.select('pickup_passes', { filters: [['child_id', 'eq', child.id], ['day', 'eq', child.day], ['used_at', 'is_null'], ['cancelled_at', 'is_null']], order: 'issued_at' }), [child.id]);
  const pass = passes.data?.find((p) => p.id === who);
  return html`<${FormModal} title=${'Sign out ' + nameOf(child)} submit="Release child" onClose=${onClose} onSubmit=${async (v) => {
      if (!v.who) throw new Error('Choose who is collecting.');
      if (pass) {
        const r = await db.rpc('sign_out_with_pass', { p_pass: pass.id, p_code: v.code, p_identity_checked: v.checked, p_note: v.note });
        if (!r.ok) throw new Error(`Wrong code. Do not release the child. ${r.left ? `${r.left} ${r.left > 1 ? 'tries' : 'try'} left.` : 'Call the manager.'}`);
        return `${nameOf(child)} has gone home with ${pass.person}.`;
      }
      const other = v.who === 'other';
      await db.rpc('sign_out', { p_child: child.id, p_contact: other ? null : v.who, p_identity_checked: v.checked, p_other_name: other ? v.name : null, p_confirmed_by: other ? v.confirmed : null, p_note: v.note });
      return `${nameOf(child)} has gone home.`;
    }}>
    ${child.custody_note && html`<${Notice} tone="bad"><b>Custody note:</b> ${child.custody_note}<//>`}
    ${blocked.length > 0 && html`<${Notice} tone="bad"><b>Must not collect:</b> ${blocked.map((k) => `${k.full_name} (${k.relationship})`).join(', ')}<//>`}
    ${doses.length > 0 && html`<${Notice} tone="warn"><b>Tell the parent. Medicine given today:</b> ${doses.map((d) => `${medicine(d)} ${d.dose} at ${timeIn(centre.timezone, d.at)}`).join(', ')}<//>`}
    <fieldset><legend>Who is collecting?</legend><div class="choices stackc">
      ${allowed.map((k) => html`<label key=${k.id}><input type="radio" name="who" value=${k.id} checked=${who === k.id} onChange=${() => setWho(k.id)} /><span><b>${k.full_name}</b>, ${k.relationship}<small> ${k.id_seen ? 'ID on file' : 'No ID on file'}</small></span></label>`)}
      ${(passes.data || []).map((p) => html`<label key=${p.id}><input type="radio" name="who" value=${p.id} checked=${who === p.id} onChange=${() => setWho(p.id)} /><span><b>${p.person}</b>, pickup pass<small> from ${p.issued_name}. Phone ${p.phone}</small></span></label>`)}
      ${isManager && html`<label><input type="radio" name="who" value="other" checked=${who === 'other'} onChange=${() => setWho('other')} /><span>Someone not on the list (manager only)</span></label>`}</div></fieldset>
    ${passes.error && html`<${Notice} tone="warn">Pickup passes could not be checked. ${passes.error.message}<//>`}
    ${pass && html`<${Field} label="Code they were given" name="code" inputmode="numeric" autocomplete="off" maxlength="7" required hint="Ask them for the 6 numbers. Never read the numbers out yourself." />`}
    ${!isManager && html`<p class="muted">Not on this list? Do not release the child. Call the manager.</p>`}
    ${who === 'other' && html`<${Field} label="Full name of the person" name="name" required /><${Field} label="How did a parent confirm this?" name="confirmed" required hint="For example: Mother confirmed by phone at 16:40." />`}
    <${Field} type="check" name="checked" required label="I have checked who they are" hint="Staff know them, or their photo ID matches the name." />
    <${Field} label="Handover note" name="note" type="area" rows="2" /><//>`;
}

export function AbsenceForm({ child, day, onClose }) {
  const a = child.absence;
  const [reason, setReason] = useState(a?.reason || 'illness');
  return html`<${FormModal} title=${nameOf(child) + ' is absent'} submit="Save absence" onClose=${onClose} onSubmit=${async (v) => {
      await db.rpc('record_absence', { p_child: child.id, p_day: day, p_reason: v.reason, p_symptom: v.symptom || null, p_return_check: !!v.check, p_note: v.note });
      return 'Absence saved.';
    }}>
    ${child.contacts.filter((k) => k.is_guardian).map((k) => html`<p key=${k.id}>${k.full_name} (${k.relationship}): <${Phone} n=${k.phone} /></p>`)}
    <${Field} label="Reason" name="reason" type="select" value=${reason} options=${REASONS} onChange=${(e) => setReason(e.target.value)} />
    ${reason === 'illness' && html`<${Field} label="Main symptom" name="symptom" value=${a?.symptom} required list="symptoms" hint="Use the same word each time, so spreading illness is spotted." />
      <datalist id="symptoms">${['fever', 'vomiting', 'diarrhoea', 'rash', 'cough', 'red eyes', 'malaria'].map((s) => html`<option value=${s} />`)}</datalist>
      <${Field} type="check" name="check" value=${a?.return_check} label="It could spread" hint="Staff must confirm the child is well before the next sign-in." />`}
    <${Field} label="Note" name="note" type="area" rows="2" value=${a?.note} /><//>`;
}

export function CorrectForm({ child, visit, onClose }) {
  const tz = useApp().centre.timezone;
  return html`<${FormModal} title=${`Correct ${nameOf(child)}, ${showDay(visit.day)}`} submit="Save correction" onClose=${onClose} onSubmit=${async (v) => {
      await db.rpc('correct_attendance', { p_id: visit.id, p_in: toIso(tz, visit.day, v.in), p_out: toIso(tz, visit.day, v.out), p_collected_by: v.by, p_reason: v.reason });
      return 'Record corrected.';
    }}><div class="form">
    <${Field} label="Signed in" name="in" type="time" value=${timeIn(tz, visit.signed_in_at)} required />
    <${Field} label="Signed out" name="out" type="time" value=${timeIn(tz, visit.signed_out_at)} hint="Leave empty if still here." />
    <${Field} label="Collected by" name="by" value=${visit.collected_by_name} wide />
    <${Field} label="Reason for the correction" name="reason" required wide /></div><//>`;
}

export const Choice = ({ legend, name, options, required }) => html`<fieldset><legend>${legend}${required ? html`<span class="req" aria-hidden="true"> *</span>` : ''}</legend><div class="choices">
  ${options.map(([v, t]) => html`<label key=${v}><input type="radio" name=${name} value=${v} required=${required} />${t}</label>`)}</div></fieldset>`;
