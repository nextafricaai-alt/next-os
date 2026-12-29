import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Phone, Field, FormModal, showAt, orNull } from '../ui.js';
import { db } from '../db.js';
import { Prices } from './money.js';

export const ROLES = { owner: 'Owner', manager: 'Manager', staff: 'Staff' };

export function Settings({ part }) {
  const { isManager, me } = useApp();
  const [tab, setTab] = useState(part || 'rooms');
  if (!isManager) return html`<${Page} title="Settings"><${Notice}>Only managers can change settings.<//><//>`;
  const View = { rooms: Rooms, staff: Staff, centres: Centres, prices: Prices, activity: Activity }[tab] || Rooms;
  return html`<${Page} title="Settings"><${Tabs} label="Settings" value=${tab} onChange=${setTab} items=${[['rooms', 'Rooms'], ['staff', 'Staff'], ['centres', me.role === 'owner' ? 'Centres' : 'Centre'], ['prices', 'Prices'], ['activity', 'Activity record']]} /><${View} /><//>`;
}

function Rooms() {
  const { centre, allRooms, refresh } = useApp();
  const [edit, setEdit] = useState(null);
  const list = allRooms.filter((r) => r.centre_id === centre.id);
  return html`<${Panel} title=${'Rooms at ' + centre.name} flush actions=${html`<button class="primary" onClick=${() => setEdit({})}>Add room</button>`}>
    ${list.length ? html`<table class="cards"><thead><tr><th>Room</th><th>Ages</th><th>Capacity</th><th>Children per staff member</th><th></th></tr></thead><tbody>${list.map((r) => html`<tr key=${r.id}><td><span class="name">${r.name}</span> ${!r.active && html`<${Badge}>Closed<//>`}</td><td>${r.min_age_months} to ${r.max_age_months} months</td><td>${r.capacity} children</td><td data-l="Children per staff member">${r.children_per_staff}</td>
      <td class="right"><button onClick=${() => setEdit(r)}>Edit</button></td></tr>`)}</tbody></table>` : html`<${Empty}>No rooms yet.<//>`}
    ${edit && html`<${FormModal} title=${edit.id ? 'Edit room' : 'Add room'} onClose=${() => { setEdit(null); refresh(); }} onSubmit=${async (v) => {
        const r = { name: v.name, min_age_months: +v.min, max_age_months: +v.max, capacity: +v.cap, children_per_staff: +v.ratio };
        if (r.max_age_months <= r.min_age_months) throw new Error('The oldest age must be above the youngest.');
        if (edit.id) await db.update('rooms', edit.id, { ...r, active: v.active }); else await db.insert('rooms', { ...r, centre_id: centre.id });
        return 'Room saved.';
      }}><div class="form"><${Field} label="Name" name="name" value=${edit.name} required wide /><${Field} label="Youngest (months)" name="min" type="number" min="0" value=${edit.min_age_months ?? 0} required /><${Field} label="Oldest (months)" name="max" type="number" min="1" value=${edit.max_age_months ?? 72} required />
        <${Field} label="Capacity" name="cap" type="number" min="1" value=${edit.capacity} required /><${Field} label="Children per staff member" name="ratio" type="number" min="1" value=${edit.children_per_staff} required hint="Use your regulator's limit or stricter." />
        ${edit.id && html`<${Field} type="check" name="active" label="Room is in use" value=${edit.active} />`}</div><//>`}<//>`;
}

function Staff() {
  const { me, centre, centres, members, refresh } = useApp();
  const [edit, setEdit] = useState(null);
  const owner = me.role === 'owner';
  const list = members.filter((p) => !p.centre_id || p.centre_id === centre.id);
  return html`<${Panel} title=${'People at ' + centre.name} flush actions=${html`<button class="primary" onClick=${() => setEdit({ role: 'staff', centre_id: centre.id, active: true })}>Add person</button>`}>
    <table class="cards"><thead><tr><th>Name</th><th>Role</th><th>Phone</th><th>Login</th><th></th></tr></thead><tbody>${list.map((p) => html`<tr key=${p.id}><td><span class="name">${p.full_name}</span><small>${p.email}</small></td><td>${ROLES[p.role]}${p.centre_id ? '' : ', all centres'}</td><td><${Phone} n=${p.phone} /></td>
      <td>${!p.active ? html`<${Badge}>No access<//>` : p.user_id ? html`<${Badge} tone="good">Active<//>` : html`<${Badge} tone="warn">Not set up yet<//>`}</td><td class="right">${(owner || p.role === 'staff') && html`<button onClick=${() => setEdit(p)}>Edit</button>`}</td></tr>`)}</tbody></table>
    ${edit && html`<${FormModal} title=${edit.id ? 'Edit person' : 'Add person'} onClose=${() => { setEdit(null); refresh(); }} onSubmit=${async (v) => {
        const role = owner ? v.role : 'staff', at = role === 'owner' ? null : owner ? orNull(v.centre) : centre.id;
        if (role === 'staff' && !at) throw new Error('Staff must belong to one centre.');
        const r = { full_name: v.name, phone: orNull(v.phone), role, centre_id: at };
        if (edit.id) await db.update('members', edit.id, { ...r, active: v.active }); else await db.insert('members', { ...r, org_id: me.org_id, email: v.email.toLowerCase() });
        return edit.id ? 'Saved.' : `Added. Ask them to open Pikadon and choose "Create an account", using ${v.email}.`;
      }}><div class="form"><${Field} label="Full name" name="name" value=${edit.full_name} required wide />
        ${edit.id ? html`<p class="wide">${edit.email}</p>` : html`<${Field} label="Email" name="email" type="email" required wide hint="They sign in with this email. It cannot be changed later." />`}<${Field} label="Phone" name="phone" type="tel" value=${edit.phone} />
        ${owner && html`<${Field} label="Role" name="role" type="select" value=${edit.role} options=${Object.entries(ROLES)} /><${Field} label="Centre" name="centre" type="select" value=${edit.centre_id} options=${[...centres.map((c) => [c.id, c.name]), ['', 'All centres']]} wide hint="Owners always see all centres." />`}
        ${edit.id && html`<${Field} type="check" name="active" label="Can use Pikadon" hint="Untick to remove access straight away. Their past records stay." value=${edit.active} />`}</div><//>`}<//>`;
}

function Centres() {
  const { me, centres, refresh } = useApp();
  const [edit, setEdit] = useState(null);
  const hm = (t) => (t || '').slice(0, 5);
  return html`<${Panel} title="Centres" flush actions=${me.role === 'owner' && html`<button class="primary" onClick=${() => setEdit({})}>Add centre</button>`}>
    <table class="cards"><thead><tr><th>Centre</th><th>Phone</th><th>Hours</th><th>Absence check</th><th></th></tr></thead><tbody>${centres.map((c) => html`<tr key=${c.id}><td><span class="name">${c.name}</span> <${Badge}>${c.code}<//><small>${c.address}</small></td><td><${Phone} n=${c.phone} /></td><td>${hm(c.opens_at)} to ${hm(c.closes_at)}</td><td data-l="Absence check">${hm(c.absence_followup_at)}</td><td class="right"><button onClick=${() => setEdit(c)}>Edit</button></td></tr>`)}</tbody></table>
    ${edit && html`<${FormModal} title=${edit.id ? 'Edit centre' : 'Add centre'} onClose=${() => { setEdit(null); refresh(); }} onSubmit=${async (v) => {
        if (v.opens >= v.closes) throw new Error('Closing time must be after opening time.');
        const r = { name: v.name, phone: orNull(v.phone), address: orNull(v.address), opens_at: v.opens, closes_at: v.closes, absence_followup_at: v.check, currency: v.currency.toUpperCase(), phone_prefix: v.prefix.replace(/\D/g, '') };
        if (edit.id) await db.update('centres', edit.id, r); else await db.insert('centres', { ...r, org_id: me.org_id, code: v.code.toUpperCase() });
        return 'Centre saved.';
      }}><div class="form"><${Field} label="Name" name="name" value=${edit.name} required wide />${!edit.id && html`<${Field} label="Short code" name="code" required pattern="[A-Za-z0-9]{2,8}" hint="2 to 8 letters or numbers. Used in incident numbers and cannot be changed." wide />`}
        <${Field} label="Phone" name="phone" type="tel" value=${edit.phone} /><${Field} label="Address" name="address" value=${edit.address} /><${Field} label="Opens" name="opens" type="time" value=${hm(edit.opens_at) || '07:30'} required /><${Field} label="Closes" name="closes" type="time" value=${hm(edit.closes_at) || '17:30'} required />
        <${Field} label="Call about unexplained absences from" name="check" type="time" value=${hm(edit.absence_followup_at) || '09:30'} required /><${Field} label="Currency" name="currency" value=${edit.currency || 'UGX'} required pattern="[A-Za-z]{3}" /><${Field} label="Country phone code" name="prefix" value=${edit.phone_prefix || '256'} required hint="Used to open WhatsApp." /></div><//>`}<//>`;
}

const THINGS = { centres: 'centre', members: 'staff record', rooms: 'room', children: 'child file', child_allergies: 'allergy', child_contacts: 'contact', attendance: 'attendance', absences: 'absence', daily_entries: 'daily log entry', incidents: 'incident', medications: 'medicine', medication_doses: 'medicine dose', families: 'family', rate_cards: 'prices', child_plans: 'fee plan', invoices: 'invoice', charges: 'charge', payments: 'payment', reminders: 'reminder', daily_updates: 'daily update', photos: 'photo', photo_children: 'photo', notices: 'notice', milestones: 'milestone', concerns: 'concern', shifts: 'shift', time_entries: 'hours worked', timesheet_locks: 'week lock', leave_requests: 'leave', menu_items: 'menu', stock_items: 'stock item', expenses: 'spending', cleaning_tasks: 'cleaning task', repairs: 'repair', compliance_items: 'licence or certificate', budgets: 'budget' };
const VERBS = { insert: 'Added', update: 'Changed', delete: 'Removed' };
function Activity() {
  const { centre, memberName } = useApp();
  const [n, setN] = useState(100);
  const data = useLoad(() => db.select('audit_log', { filters: [['centre_id', 'eq', centre.id]], order: 'at', desc: true, limit: n }), [centre.id, n]);
  const what = (r) => { const v = r.after || r.before; return v.ref || v.number || v.receipt || v.description || v.title || v.dish || v.issue || v.skill || v.plan || v.full_name || v.allergen || v.name || (v.first_name && `${v.first_name} ${v.last_name}`) || v.kind || (v.outcome && `${v.outcome} ${v.dose || ''}`) || ''; };
  const changes = (r) => r.action !== 'update' ? '' : Object.keys(r.after).filter((k) => JSON.stringify(r.after[k]) !== JSON.stringify(r.before[k])).map((k) => k.replace(/_/g, ' ')).join(', ');
  return html`<${Panel} title="Who changed what" flush><${Loaded} of=${data}>${(rows) => rows.length ? html`<table class="cards"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Fields changed</th></tr></thead><tbody>${rows.map((r) => html`<tr key=${r.id}><td class="nowrap">${showAt(centre.timezone, r.at)}</td><td>${r.member_id ? memberName(r.member_id) : 'System'}</td><td>${VERBS[r.action]} ${THINGS[r.table_name]} <b>${what(r)}</b></td><td>${changes(r)}</td></tr>`)}</tbody></table>
    ${rows.length >= n && html`<p class="pad"><button onClick=${() => setN(n + 100)}>Show more</button></p>`}` : html`<${Empty}>Nothing yet.<//>`}<//><//>`;
}
