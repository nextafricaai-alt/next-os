import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Allergies, Phone, Field, FormModal, nameOf, age, dayIn, showDay, showAt, timeIn, addDays, DAYS, orNull } from '../ui.js';
import { db, selectIn } from '../db.js';
import { Face } from '../brand.js';
import { Timeline } from './log.js';
import { ChildMedicine } from './medicine.js';
import { reasonText } from '../day.js';
import { Rhythm } from './family-extras.js';
import { ChildFees } from './money.js';
import { ChildMilestones } from './parents.js';

export const STATUS = { enquiry: 'Enquiry', waitlist: 'Waiting list', enrolled: 'Enrolled', left: 'Left' };
const TONE = { enrolled: 'good', waitlist: 'info', enquiry: 'warn', left: '' };
const SOURCES = [['', 'Not recorded'], ['Referral', 'Referral'], ['Walk-in', 'Walk-in'], ['Social media', 'Social media'], ['Website', 'Website'], ['Other', 'Other']];

export function Children() {
  const { centre, rooms, isManager } = useApp();
  const [tab, setTab] = useState('enrolled');
  const [find, setFind] = useState('');
  const [room, setRoom] = useState('');
  const [adding, setAdding] = useState(false);
  const data = useLoad(async () => {
    const list = await db.select('children', { filters: [['centre_id', 'eq', centre.id]], order: 'first_name' });
    const ids = list.map((c) => c.id);
    const [al, ct] = await Promise.all([selectIn('child_allergies', 'child_id', ids), selectIn('child_contacts', 'child_id', ids, { filters: [['is_guardian', 'eq', true]] })]);
    return list.map((c) => ({ ...c, allergies: al.filter((a) => a.child_id === c.id), guardian: ct.find((k) => k.child_id === c.id) }));
  }, [centre.id]);
  const today = dayIn(centre.timezone);
  return html`<${Page} title="Children" actions=${isManager && html`<button class="primary" onClick=${() => setAdding(true)}>Add child</button>`}>
    <${Loaded} of=${data}>${(list) => {
      const rows = list.filter((c) => c.status === tab && (!room || c.room_id === room) && `${c.first_name} ${c.known_as || ''} ${c.last_name} ${c.guardian?.full_name || ''}`.toLowerCase().includes(find.toLowerCase()));
      return html`<${Tabs} label="Status" value=${tab} onChange=${setTab} items=${Object.entries(STATUS).map(([k, t]) => [k, t, list.filter((c) => c.status === k).length])} />
        <div class="filters"><input type="search" placeholder="Find a child or parent" aria-label="Find a child or parent" value=${find} onInput=${(e) => setFind(e.target.value)} />
          <select aria-label="Room" value=${room} onChange=${(e) => setRoom(e.target.value)}><option value="">All rooms</option>${rooms.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></div>
        <${Panel} flush>${rows.length ? html`<table class="cards"><thead><tr><th>Name</th><th>Age</th><th>Room</th><th>Parent or guardian</th></tr></thead><tbody>
          ${rows.map((c) => html`<tr key=${c.id}><td class="who"><${Face} name=${nameOf(c)} /><a class="name" href=${'#/children/' + c.id}>${nameOf(c)}</a> <${Allergies} list=${c.allergies} /></td><td>${age(c.date_of_birth, today)}</td>
            <td>${rooms.find((r) => r.id === c.room_id)?.name || (c.room_id ? 'Closed room' : 'No room yet')}</td><td>${c.guardian ? html`${c.guardian.full_name}<small><${Phone} n=${c.guardian.phone} /></small>` : html`<span class="muted">Not added</span>`}</td></tr>`)}</tbody></table>`
          : html`<${Empty}>${find || room ? 'No matches.' : `No children under "${STATUS[tab]}".`}<//>`}<//>`;
    }}<//>
    ${adding && html`<${FormModal} title="Add child" submit="Add child" onClose=${() => setAdding(false)} onSubmit=${async (v) => {
        const c = await db.insert('children', { centre_id: centre.id, first_name: v.first, last_name: v.last, date_of_birth: orNull(v.dob), sex: orNull(v.sex), source: orNull(v.source), status: v.status });
        location.hash = '#/children/' + c.id;
        return 'Child added. Complete the file to enrol them.';
      }}><div class="form"><${Field} label="First name" name="first" required /><${Field} label="Last name" name="last" required />
        <${Field} label="Date of birth" name="dob" type="date" max=${today} /><${Field} label="Sex" name="sex" type="select" options=${[['', 'Not recorded'], ['female', 'Girl'], ['male', 'Boy']]} />
        <${Field} label="Start as" name="status" type="select" options=${[['enquiry', 'Enquiry'], ['waitlist', 'Waiting list']]} /><${Field} label="How they found us" name="source" type="select" options=${SOURCES} /></div><//>`}<//>`;
}

export function Child({ id, part }) {
  const { centre, centres, rooms, isManager, memberName, toast } = useApp();
  const [modal, setModal] = useState(null);
  const [view, setView] = useState(part || 'file');
  const data = useLoad(async () => {
    const mine = [['child_id', 'eq', id]];
    const [[c], allergies, contacts] = await Promise.all([db.select('children', { filters: [['id', 'eq', id]] }), db.select('child_allergies', { filters: mine }), db.select('child_contacts', { filters: mine, order: 'full_name' })]);
    if (!c) return {};
    const gaps = await db.rpc('enrolment_gaps', { p_child: id });
    return { c, allergies, contacts, gaps };
  }, [id]);
  const close = () => { setModal(null); data.reload(); };
  const remove = async (table, row, what) => {
    if (!confirm(`Remove ${what}?`)) return;
    try { await db.remove(table, row.id); toast('Removed.'); data.reload(); } catch (e) { toast(e.message); }
  };
  return html`<p><a href="#/children">All children</a></p><${Loaded} of=${data}>${({ c, allergies, contacts, gaps }) => {
    if (!c) return html`<${Notice} tone="bad">This child was not found, or you do not have access.<//>`;
    const its = centres.find((x) => x.id === c.centre_id) || centre, today = dayIn(its.timezone);
    const edit = (type) => isManager && html`<button onClick=${() => setModal({ type })}>Edit</button>`;
    const blocked = contacts.filter((k) => k.collection === 'blocked');
    return html`<${Page} hero face=${nameOf(c)} title=${nameOf(c)} sub=${html`<${Badge} tone=${TONE[c.status]}>${STATUS[c.status]}<//> ${age(c.date_of_birth, today)}, ${rooms.find((r) => r.id === c.room_id)?.name || 'no room yet'}`}
        actions=${isManager && html`${c.status !== 'enrolled' && html`<button class="primary" disabled=${gaps.length > 0} onClick=${() => setModal({ type: 'enrol' })}>Enrol</button>`}
          ${c.status === 'enquiry' && html`<button onClick=${() => setModal({ type: 'wait' })}>Move to waiting list</button>`}
          ${c.status !== 'left' && html`<button onClick=${() => setModal({ type: 'left' })}>${c.status === 'enrolled' ? 'Mark as left' : 'Close enquiry'}</button>`}`}>
      ${allergies.map((a) => html`<${Notice} key=${a.id} tone=${a.severity === 'severe' ? 'bad' : 'warn'}><b>${a.allergen}, ${a.severity} allergy.</b> ${a.reaction || ''} ${a.emergency_action ? html`<b>Do this:</b> ${a.emergency_action}` : ''}<//>`)}
      ${blocked.length > 0 && html`<${Notice} tone="bad"><b>Must not collect:</b> ${blocked.map((k) => `${k.full_name} (${k.relationship})`).join(', ')}<//>`}
      ${c.custody_note && html`<${Notice} tone="bad"><b>Custody note:</b> ${c.custody_note}<//>`}
      ${c.status !== 'enrolled' && c.status !== 'left' && gaps.length > 0 && html`<${Notice}><b>Needed before enrolling:</b> ${gaps.join(', ')}.<//>`}
      <${Tabs} label="Section" value=${view} onChange=${setView} items=${[['file', 'File'], ['medicine', 'Medicine'], ['milestones', 'Milestones'], ['days', 'Attendance and daily log'], ...(isManager ? [['fees', 'Fees']] : [])]} />
      ${view === 'medicine' ? html`<${ChildMedicine} child=${c} contacts=${contacts} allergies=${allergies} tz=${its.timezone} />` : view === 'milestones' ? html`<${ChildMilestones} child=${c} its=${its} />` : view === 'fees' ? html`<${ChildFees} child=${c} its=${its} />` : view === 'days' ? html`<div><${Rhythm} id=${id} tz=${its.timezone} load=${() => db.rpc('child_rhythm', { p_child: id })} /><${Days} child=${c} tz=${its.timezone} memberName=${memberName} /></div>` : html`
      <${Panel} title="Parents and people who can collect" flush actions=${isManager && html`<button onClick=${() => setModal({ type: 'contact' })}>Add person</button>`}>
        ${contacts.length ? html`<table class="cards"><thead><tr><th>Name</th><th>Phone</th><th>Role</th><th>Collecting</th><th></th></tr></thead><tbody>${contacts.map((k) => html`<tr key=${k.id}>
          <td><span class="name">${k.full_name}</span><small>${k.relationship}</small></td><td><${Phone} n=${k.phone} /></td><td>${[k.is_guardian && 'Parent or guardian', k.is_emergency && 'Emergency contact', k.app_access && 'Uses the parent app'].filter(Boolean).join(', ')}</td>
          <td data-l="Collecting">${k.collection === 'blocked' ? html`<${Badge} tone="bad">Must not collect<//>` : k.collection === 'allowed' ? html`<${Badge} tone="good">Can collect<//><small>${k.id_seen ? 'ID on file' : 'No ID on file'}</small>` : 'No'}</td>
          <td class="right">${isManager && html`<div class="actions"><button onClick=${() => setModal({ type: 'contact', row: k })}>Edit</button><button onClick=${() => remove('child_contacts', k, k.full_name)}>Remove</button></div>`}</td></tr>`)}</tbody></table>` : html`<${Empty}>Nobody added yet.<//>`}<//>
      <div class="cols"><${Panel} title="Health" actions=${edit('health')}><dl class="facts">
          <dt>Allergies</dt><dd>${{ unknown: 'Not checked with the parent yet', none: 'No known allergies', has: allergies.map((a) => html`<div key=${a.id}>${a.allergen} (${a.severity}) ${isManager && html`<button class="link" onClick=${() => setModal({ type: 'allergy', row: a })}>Edit</button> <button class="link" onClick=${() => remove('child_allergies', a, 'the ' + a.allergen + ' allergy')}>Remove</button>`}</div>`) }[c.allergy_status]}
            ${isManager && html`<div><button class="link" onClick=${() => setModal({ type: 'allergy' })}>Add allergy</button></div>`}</dd>
          <${Fact} t="Medical conditions" v=${c.medical_conditions} /><${Fact} t="Food needs" v=${c.dietary_needs} /><${Fact} t="Clinic" v=${c.clinic} /><${Fact} t="Immunisation card" v=${c.immunisation_seen ? 'Seen' : 'Not seen'} /></dl><//>
        <${Panel} title="Details" actions=${edit('details')}><dl class="facts">
          <${Fact} t="Full name" v=${`${c.first_name} ${c.last_name}`} /><${Fact} t="Date of birth" v=${showDay(c.date_of_birth)} /><${Fact} t="Start date" v=${showDay(c.start_date)} />
          ${c.end_date && html`<${Fact} t="Left on" v=${`${showDay(c.end_date)}. ${c.left_reason || ''}`} />`}
          <${Fact} t="Days" v=${c.attend_days.slice().sort().map((d) => DAYS[d - 1]).join(', ')} /><${Fact} t="Home address" v=${c.home_address} /><${Fact} t="Languages" v=${c.languages} /><${Fact} t="Found us through" v=${c.source} />
          <${Fact} t="Consent" v=${`Photos: ${c.photo_consent ? 'yes' : 'no'}. Trips: ${c.trip_consent ? 'yes' : 'no'}.`} /><${Fact} t="About this child" v=${c.about} /></dl><//></div>`}
      ${modal?.type === 'details' && html`<${Details} c=${c} today=${today} onClose=${close} />`}
      ${modal?.type === 'health' && html`<${FormModal} title="Health" onClose=${close} onSubmit=${async (v) => { await db.update('children', id, { ...(allergies.length ? {} : { allergy_status: v.al }), medical_conditions: orNull(v.med), dietary_needs: orNull(v.diet), clinic: orNull(v.clinic), immunisation_seen: v.imm }); return 'Saved.'; }}>
        ${allergies.length ? '' : html`<${Field} label="Allergies" name="al" type="select" value=${c.allergy_status} options=${[['unknown', 'Not checked with the parent yet'], ['none', 'Parent confirmed: no known allergies']]} hint="If there is an allergy, close this and use Add allergy." />`}
        <${Field} label="Medical conditions" name="med" type="area" value=${c.medical_conditions} hint="What staff must know, triggers to avoid, and what to do." /><${Field} label="Food needs" name="diet" type="area" rows="2" value=${c.dietary_needs} />
        <${Field} label="Clinic or doctor, with phone" name="clinic" value=${c.clinic} /><${Field} type="check" name="imm" label="Immunisation card seen" value=${c.immunisation_seen} /><//>`}
      ${modal?.type === 'allergy' && html`<${AllergyForm} child=${id} row=${modal.row} onClose=${close} />`}
      ${modal?.type === 'contact' && html`<${ContactForm} child=${id} row=${modal.row} onClose=${close} />`}
      ${modal?.type === 'enrol' && html`<${FormModal} title=${'Enrol ' + nameOf(c)} submit="Enrol" onClose=${close} onSubmit=${async () => { await db.update('children', id, { status: 'enrolled', end_date: null, left_reason: null }); return 'Enrolled. They now appear in the register.'; }}><p>The file is complete. Start date: ${showDay(c.start_date)}.</p><//>`}
      ${modal?.type === 'wait' && html`<${FormModal} title="Move to waiting list" submit="Move" onClose=${close} onSubmit=${async () => { await db.update('children', id, { status: 'waitlist' }); return 'Moved to the waiting list.'; }}><p>${nameOf(c)} will show under Waiting list.</p><//>`}
      ${modal?.type === 'left' && html`<${FormModal} title=${nameOf(c) + ' is leaving'} submit="Save" onClose=${close} onSubmit=${async (v) => { await db.update('children', id, { status: 'left', end_date: v.end, left_reason: v.why }); return 'Saved. The file is kept under Left.'; }}>
        <${Field} label="Last day" name="end" type="date" value=${today} max=${today} required /><${Field} label="Reason" name="why" type="area" rows="2" required /><//>`}<//>`;
  }}<//>`;
}

const Fact = ({ t, v }) => html`<dt>${t}</dt><dd>${v || html`<span class="muted">Not recorded</span>`}</dd>`;

function Details({ c, today, onClose }) {
  const { rooms } = useApp();
  return html`<${FormModal} title="Details" onClose=${onClose} onSubmit=${async (v) => {
      const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => v['d' + d]);
      if (!days.length) throw new Error('Choose at least one day.');
      await db.update('children', c.id, { first_name: v.first, last_name: v.last, known_as: orNull(v.known), date_of_birth: orNull(v.dob), sex: orNull(v.sex), room_id: orNull(v.room), start_date: orNull(v.start), attend_days: days,
        home_address: orNull(v.addr), languages: orNull(v.lang), source: orNull(v.source), photo_consent: v.photo, trip_consent: v.trip, custody_note: orNull(v.custody), about: orNull(v.about) });
      return 'Saved.';
    }}><div class="form"><${Field} label="First name" name="first" value=${c.first_name} required /><${Field} label="Last name" name="last" value=${c.last_name} required />
      <${Field} label="Known as" name="known" value=${c.known_as} /><${Field} label="Sex" name="sex" type="select" value=${c.sex} options=${[['', 'Not recorded'], ['female', 'Girl'], ['male', 'Boy']]} />
      <${Field} label="Date of birth" name="dob" type="date" max=${today} value=${c.date_of_birth} /><${Field} label="Start date" name="start" type="date" value=${c.start_date} />
      <${Field} label="Room" name="room" type="select" value=${c.room_id} options=${[['', 'No room yet'], ...rooms.map((r) => [r.id, r.name])]} /><${Field} label="How they found us" name="source" type="select" value=${c.source} options=${SOURCES} />
      <fieldset class="wide"><legend>Days they attend</legend><div class="choices">${DAYS.map((d, i) => html`<label key=${d}><input type="checkbox" name=${'d' + (i + 1)} defaultChecked=${c.attend_days.includes(i + 1)} />${d}</label>`)}</div></fieldset>
      <${Field} label="Home address" name="addr" value=${c.home_address} /><${Field} label="Languages at home" name="lang" value=${c.languages} />
      <${Field} label="Custody or court order" name="custody" type="area" rows="2" value=${c.custody_note} hint="Shown to staff at every sign-out." wide />
      <${Field} label="About this child" name="about" type="area" value=${c.about} hint="Comfort items, fears, sleep and meal routine, faith, what the family hopes for." wide />
      <${Field} type="check" name="photo" label="Parent agrees to photos" value=${c.photo_consent} /><${Field} type="check" name="trip" label="Parent agrees to trips" value=${c.trip_consent} /></div><//>`;
}

const AllergyForm = ({ child, row, onClose }) => {
  const [sev, setSev] = useState(row?.severity || 'mild');
  return html`<${FormModal} title=${row ? 'Edit allergy' : 'Add allergy'} onClose=${onClose} onSubmit=${async (v) => {
    const r = { allergen: v.allergen, severity: v.severity, reaction: orNull(v.reaction), emergency_action: orNull(v.action) };
    if (row) await db.update('child_allergies', row.id, r); else await db.insert('child_allergies', { child_id: child, ...r });
    return 'Allergy saved.'; }}>
    <${Field} label="Allergic to" name="allergen" value=${row?.allergen} required /><${Field} label="Severity" name="severity" type="select" value=${sev} onChange=${(e) => setSev(e.target.value)} options=${[['mild', 'Mild'], ['moderate', 'Moderate'], ['severe', 'Severe']]} />
    <${Field} label="What happens" name="reaction" value=${row?.reaction} /><${Field} label="What to do in an emergency" name="action" type="area" rows="2" value=${row?.emergency_action} required=${sev === 'severe'} /><//>`;
};

const ContactForm = ({ child, row, onClose }) => html`<${FormModal} title=${row ? 'Edit person' : 'Add person'} onClose=${onClose} onSubmit=${async (v) => {
    const r = { full_name: v.name, relationship: v.rel, phone: v.phone, email: orNull(v.email), is_guardian: v.guardian, is_emergency: v.emergency, collection: v.collection, id_seen: v.idseen, note: orNull(v.note), app_access: v.app, sees_fees: v.app && v.fees };
    if (r.app_access && (!r.is_guardian || r.collection === 'blocked')) throw new Error('Only a parent or guardian who is not blocked can use the parent app.');
    if (r.collection === 'blocked' && r.is_emergency) throw new Error('Someone who must not collect cannot be an emergency contact.');
    if (row) await db.update('child_contacts', row.id, r); else await db.insert('child_contacts', { child_id: child, ...r });
    return 'Saved.'; }}><div class="form">
  <${Field} label="Full name" name="name" value=${row?.full_name} required hint="As on their ID." /><${Field} label="Relationship" name="rel" value=${row?.relationship} required />
  <${Field} label="Phone" name="phone" type="tel" value=${row?.phone} required /><${Field} label="Email" name="email" type="email" value=${row?.email} />
  <${Field} type="check" name="guardian" label="Parent or guardian" value=${row?.is_guardian} /><${Field} type="check" name="emergency" label="Emergency contact" value=${row?.is_emergency} />
  <${Field} label="Collecting the child" name="collection" type="select" value=${row?.collection || 'no'} options=${[['no', 'Not on the pickup list'], ['allowed', 'Can collect'], ['blocked', 'Must not collect']]} />
  <${Field} type="check" name="idseen" label="ID seen and copy on file" value=${row?.id_seen} /><${Field} label="Note" name="note" value=${row?.note} wide />
  <${Field} type="check" name="app" label="Can use the parent app" hint="They sign in with the email above and see this child only." value=${row?.app_access} /><${Field} type="check" name="fees" label="Can see invoices" value=${row?.sees_fees} /></div><//>`;

function Days({ child, tz, memberName }) {
  const today = dayIn(tz);
  const [from, setFrom] = useState(addDays(today, -13));
  const [open, setOpen] = useState(null);
  const data = useLoad(async () => {
    const f = [['child_id', 'eq', child.id], ['day', 'gte', from], ['day', 'lte', addDays(from, 13)]];
    const [att, abs, ent] = await Promise.all([db.select('attendance', { filters: f, order: 'signed_in_at' }), db.select('absences', { filters: f }), db.select('daily_entries', { filters: [...f, ['voided_at', 'is_null']], order: 'at' })]);
    return { att, abs, ent };
  }, [child.id, from]);
  return html`<${Panel} flush title=${`${showDay(from, { day: 'numeric', month: 'short' })} to ${showDay(addDays(from, 13))}`} actions=${html`<button onClick=${() => setFrom(addDays(from, -14))}>Earlier</button><button disabled=${addDays(from, 14) > today} onClick=${() => setFrom(addDays(from, 14))}>Later</button>`}>
    <${Loaded} of=${data}>${({ att, abs, ent }) => {
      const days = [...new Set([...att, ...abs].map((x) => x.day))].sort().reverse();
      if (!days.length) return html`<${Empty}>Nothing recorded in these two weeks.<//>`;
      return html`<table class="cards"><thead><tr><th>Day</th><th>Attendance</th><th></th></tr></thead><tbody>${days.map((d) => {
        const visits = att.filter((a) => a.day === d), away = abs.find((a) => a.day === d), entries = ent.filter((e) => e.day === d);
        return html`<tr key=${d}><td class="nowrap">${showDay(d, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>${visits.length ? visits.map((v) => html`<div key=${v.id}>${timeIn(tz, v.signed_in_at)} to ${v.signed_out_at ? `${timeIn(tz, v.signed_out_at)}, ${v.collected_by_name}` : 'still in'}
            ${v.release_confirmed_by && html`<small>Not on the list. ${v.release_confirmed_by}</small>`}${v.correction_reason && html`<small>Corrected by ${memberName(v.corrected_by)}: ${v.correction_reason}</small>`}</div>`) : `Absent. ${reasonText(away)}`}
            ${open === d && html`<${Timeline} entries=${entries} memberName=${memberName} tz=${tz} />`}</td>
          <td class="right">${visits.length > 0 && html`<button onClick=${() => setOpen(open === d ? null : d)}>${open === d ? 'Hide log' : `Daily log (${entries.length})`}</button>`}</td></tr>`;
      })}</tbody></table>`;
    }}<//><//>`;
}
