import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Field, FormModal, Modal, nameOf, showAt, dayIn, timeIn, toIso } from '../ui.js';
import { db } from '../db.js';

const TYPES = [['injury', 'Injury'], ['illness', 'Illness'], ['behaviour', 'Behaviour'], ['security', 'Security'], ['near_miss', 'Near miss'], ['safeguarding', 'Safeguarding concern']];
const LEVELS = [['1', '1: No treatment needed'], ['2', '2: First aid here'], ['3', '3: Medical attention, head injury or allergic reaction'], ['4', '4: Emergency services or safeguarding']];
const typeName = (t) => TYPES.find(([k]) => k === t)[1];
const Level = ({ n }) => html`<${Badge} tone=${n >= 3 ? 'bad' : n === 2 ? 'warn' : ''}>Level ${n}<//>`;

export function Incidents() {
  const { centre, isManager, memberName } = useApp();
  const tz = centre.timezone;
  const [tab, setTab] = useState('open');
  const [modal, setModal] = useState(null);
  const data = useLoad(async () => {
    const f = [['centre_id', 'eq', centre.id]];
    const [list, children] = await Promise.all([db.select('incidents', { filters: f, order: 'occurred_at', desc: true }), db.select('children', { filters: f, order: 'first_name' })]);
    return { list, children };
  }, [centre.id]);
  const close = () => { setModal(null); data.reload(); };
  return html`<${Page} title="Incidents" sub=${isManager ? 'Every incident, however small.' : 'You can see the incidents you reported. Managers see all of them.'} actions=${html`<button class="primary" disabled=${!data.data} onClick=${() => setModal({ type: 'new' })}>Report incident</button>`}>
    <${Loaded} of=${data}>${({ list, children }) => {
      const rows = list.filter((i) => (tab === 'open') === !i.closed_at), child = (i) => children.find((c) => c.id === i.child_id);
      const i = modal?.id && list.find((x) => x.id === modal.id);
      return html`<${Tabs} label="Show" value=${tab} onChange=${setTab} items=${[['open', 'Open', list.filter((x) => !x.closed_at).length], ['closed', 'Closed', list.filter((x) => x.closed_at).length]]} />
        <${Panel} flush>${rows.length ? html`<table class="cards"><thead><tr><th>Number</th><th>When</th><th>Child</th><th>What</th><th>Parent</th></tr></thead><tbody>${rows.map((x) => html`<tr key=${x.id}>
          <td><button class="link name nowrap" onClick=${() => setModal({ type: 'view', id: x.id })}>${x.ref}</button></td><td class="nowrap">${showAt(tz, x.occurred_at)}</td><td>${x.child_id ? nameOf(child(x)) : 'No child involved'}</td>
          <td>${typeName(x.type)}, ${x.location} <${Level} n=${x.severity} /></td><td>${!x.child_id ? '' : x.parent_informed_at ? html`<${Badge} tone="good">Informed<//>` : x.type === 'safeguarding' ? html`<${Badge}>Manager decides<//>` : html`<${Badge} tone="bad">Not informed<//>`}</td></tr>`)}</tbody></table>` : html`<${Empty}>No ${tab} incidents.<//>`}<//>
        ${modal?.type === 'new' && html`<${Report} children_=${children.filter((c) => c.status === 'enrolled')} onClose=${close} />`}
        ${modal?.type === 'view' && i && html`<${Modal} title=${i.ref} onClose=${() => setModal(null)}><div class="modal-body"><p><b>${typeName(i.type)}</b> <${Level} n=${i.severity} /></p><dl class="facts">
            <dt>Child</dt><dd>${i.child_id ? nameOf(child(i)) : 'No child involved'}</dd><dt>When and where</dt><dd>${showAt(tz, i.occurred_at)}, ${i.location}</dd><dt>What happened</dt><dd>${i.description}</dd><dt>What was done</dt><dd>${i.action_taken}</dd>
            <dt>Reported by</dt><dd>${memberName(i.reported_by)}, ${showAt(tz, i.reported_at)}</dd>${i.child_id && html`<dt>Parent informed</dt><dd>${i.parent_informed_at ? `${i.parent_informed_name}, ${showAt(tz, i.parent_informed_at)}, by ${memberName(i.parent_informed_by)}` : 'Not yet'}</dd>`}
            ${i.closed_at && html`<dt>Cause</dt><dd>${i.root_cause}</dd><dt>Prevention</dt><dd>${i.prevention}</dd><dt>Closed</dt><dd>${memberName(i.closed_by)}, ${showAt(tz, i.closed_at)}</dd>`}</dl></div>
          ${isManager && !i.closed_at && html`<div class="modal-foot">${i.child_id && !i.parent_informed_at && html`<button onClick=${() => setModal({ type: 'told', id: i.id })}>Parent informed</button>`}<button class="primary" onClick=${() => setModal({ type: 'close', id: i.id })}>Close incident</button></div>`}<//>`}
        ${modal?.type === 'told' && i && html`<${FormModal} title="Parent informed" onClose=${close} onSubmit=${async (v) => { await db.rpc('incident_parent_informed', { p_id: i.id, p_name: v.name }); return 'Saved.'; }}><${Field} label="Who did you speak to?" name="name" required /><//>`}
        ${modal?.type === 'close' && i && html`<${FormModal} title=${'Close ' + i.ref} submit="Close incident" onClose=${close} onSubmit=${async (v) => { await db.rpc('close_incident', { p_id: i.id, p_root_cause: v.cause, p_prevention: v.prevent }); return 'Incident closed.'; }}><${Field} label="Why did it happen?" name="cause" type="area" rows="2" required /><${Field} label="What will stop it happening again?" name="prevent" type="area" rows="2" required /><//>`}`;
    }}<//><//>`;
}

function Report({ children_, onClose }) {
  const { centre } = useApp();
  const tz = centre.timezone, today = dayIn(tz);
  return html`<${FormModal} title="Report incident" submit="Send report" onClose=${onClose} onSubmit=${async (v) => {
      const now = v.day === today && v.time === timeIn(tz, new Date());
      const r = await db.rpc('report_incident', { p_centre: centre.id, p_child: v.child || null, p_occurred_at: now ? new Date().toISOString() : toIso(tz, v.day, v.time), p_type: v.type, p_severity: Number(v.severity), p_location: v.where, p_description: v.what, p_action: v.action });
      return `Reported as ${r.ref}. Tell the manager now.`;
    }}><${Notice} tone="warn">Make the child safe first. Tell the manager within 15 minutes.<//><div class="form">
    <${Field} label="Child" name="child" type="select" wide options=${[['', 'No child involved'], ...children_.map((c) => [c.id, nameOf(c)])]} />
    <${Field} label="Type" name="type" type="select" options=${TYPES} /><${Field} label="How serious" name="severity" type="select" options=${LEVELS} />
    <${Field} label="Date" name="day" type="date" value=${today} max=${today} required /><${Field} label="Time" name="time" type="time" value=${timeIn(tz, new Date())} required />
    <${Field} label="Where" name="where" required wide /><${Field} label="What happened" name="what" type="area" required wide hint="Facts only. Use the exact words people said." /><${Field} label="What was done" name="action" type="area" rows="2" required wide /></div><//>`;
}
