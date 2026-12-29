// Reminders to parents: what is due today, who has seen it, and which ones Pikadon makes by itself.
import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Phone, Field, FormModal, nameOf, dayIn, showDay, showAt, addDays, orNull } from '../ui.js';
import { db } from '../db.js';
import { waNumber } from './money.js';

const RULES = {
  fee_due: ['Fees due soon', 'days before the due date', 0], fee_late: ['Fees overdue', 'days after the due date. Shown again at 3, 10 and 21 days', 1], booking: ['A premium service is coming', 'days before', 0],
  medicine: ['Medicine permission is ending', 'days before the last day', 0], immunisation: ['Immunisation card not seen'], tomorrow: ['What to bring next time, from the teacher\'s daily update'], report: ['A new progress report', 'days on show', 1],
};
const short = { weekday: 'short', day: 'numeric', month: 'short' };

export function Reminders({ part }) {
  const { centre, rooms, isManager, me, toast, memberName } = useApp();
  const [tab, setTab] = useState(part || 'todo'), [modal, setModal] = useState(null), today = dayIn(centre.timezone), at = ['centre_id', 'eq', centre.id];
  const data = useLoad(async () => {
    const [now, written, rules, children] = await Promise.all([db.rpc('centre_reminders', { p_centre: centre.id }), db.select('parent_reminders', { filters: [at, ['due_on', 'gte', today], ['cancelled_at', 'is_null']], order: 'due_on' }), db.rpc('reminder_settings', { p_centre: centre.id }), db.select('children', { filters: [at, ['status', 'eq', 'enrolled']], order: 'first_name' })]);
    return { now, written, rules, children };
  }, [centre.id]);
  const close = () => { setModal(null); data.reload(); };
  const cancel = async (r) => { if (!confirm(`Cancel "${r.title}"? Parents will no longer see it.`)) return; try { await db.rpc('cancel_reminder', { p_id: r.id }); toast('Cancelled.'); } catch (e) { toast(e.message); } data.reload(); };
  return html`<${Loaded} of=${data}>${({ now, written, rules, children }) => {
    const open = now.filter((r) => !r.seen_at && !r.messaged_at).sort((a, b) => a.app_access - b.app_access), done = now.filter((r) => r.seen_at || r.messaged_at), offApp = open.filter((r) => !r.app_access).length;
    const row = (r) => html`<tr key=${r.key + r.person + r.child}><td><span class="name">${r.title}</span><small>${r.body}</small></td><td>${r.person}<small>${r.child}</small></td>
      <td>${r.seen_at ? html`<${Badge} tone="good">Seen ${showAt(centre.timezone, r.seen_at)}<//>` : r.messaged_at ? html`<${Badge} tone="good">Messaged ${showAt(centre.timezone, r.messaged_at)}<//><small>${r.messaged_by}</small>` : r.app_access ? html`<${Badge} tone="info">In their app, not seen<//>` : html`<${Badge} tone="warn">Not on the app<//>`}</td>
      <td class="right"><button class=${!r.app_access && !r.messaged_at ? 'primary' : ''} onClick=${() => setModal({ type: 'message', r })}>${r.messaged_at ? 'Message again' : 'Message'}</button></td></tr>`;
    const table = (list, none) => list.length ? html`<table class="cards"><thead><tr><th>Reminder</th><th>For</th><th>Status</th><th></th></tr></thead><tbody>${list.map(row)}</tbody></table>` : html`<${Empty}>${none}<//>`;
    return html`<${Page} title="Reminders" sub="Parents on the app see these by themselves. Message the others." actions=${html`<button class="primary" onClick=${() => setModal({ type: 'new' })}>New reminder</button>`}>
      <div class="stats three"><div><b>${offApp}</b><span>Not on the app, to message</span></div><div><b>${open.length - offApp}</b><span>In the app, not seen yet</span></div><div><b>${done.length}</b><span>Seen or messaged</span></div></div>
      <${Tabs} label="Reminders" value=${tab} onChange=${setTab} items=${[['todo', 'To follow up', open.length], ['done', 'Done', done.length], ['written', 'Written by us', written.length], ['auto', 'Automatic']]} />
      ${tab === 'todo' ? html`<${Panel} flush>${table(open, 'Nothing to follow up.')}<//>` : tab === 'done' ? html`<${Panel} flush>${table(done, 'Nobody has seen or been sent a reminder yet.')}<//>`
        : tab === 'written' ? html`<${Panel} flush>${written.length ? html`<ul class="todo">${written.map((r) => { const who = now.filter((x) => x.key === 'custom:' + r.id), got = who.filter((x) => x.seen_at || x.messaged_at).length; return html`<li key=${r.id}><span><b>${r.title}</b><br /><span class="pre">${r.body}</span><br /><small>For ${showDay(r.due_on, short)}. ${r.child_id ? nameOf(children.find((c) => c.id === r.child_id)) : r.room_id ? rooms.find((x) => x.id === r.room_id)?.name : 'All families'}. ${memberName(r.sent_by)}</small></span><span class="actions">${r.show_from > today ? html`<${Badge}>Shows from ${showDay(r.show_from, short)}<//>` : html`<${Badge} tone=${got === who.length ? 'good' : 'info'}>${got} of ${who.length} reached<//>`}${(isManager || r.sent_by === me.id) && html`<button onClick=${() => cancel(r)}>Cancel</button>`}</span></li>`; })}</ul>` : html`<${Empty}>None planned.<//>`}<//>`
        : html`<${Panel} title="Pikadon makes these by itself" flush><ul class="todo">${rules.map((r) => { const [t, days] = RULES[r.kind]; return html`<li key=${r.kind}><span><b>${t}</b>${days && html`<br /><small>${r.days} ${r.days === 1 ? days.replace('days', 'day') : days}.</small>`}</span><span class="actions"><${Badge} tone=${r.enabled ? 'good' : ''}>${r.enabled ? 'On' : 'Off'}<//>${isManager && html`<button aria-label=${'Change ' + t} onClick=${() => setModal({ type: 'rule', r })}>Change</button>`}</span></li>`; })}</ul><//><p class="muted">They appear in the parent's app on the right day and go when the matter is settled. Pikadon does not send texts or emails by itself.</p>`}
      ${modal?.type === 'new' && html`<${NewReminder} children=${children} today=${today} onClose=${() => { setTab('written'); close(); }} />`}
      ${modal?.type === 'message' && html`<${Message} r=${modal.r} onClose=${close} />`}
      ${modal?.type === 'rule' && html`<${FormModal} title=${RULES[modal.r.kind][0]} onClose=${close} onSubmit=${async (v) => { await db.rpc('set_reminder_rule', { p_centre: centre.id, p_kind: modal.r.kind, p_enabled: v.on, p_days: v.days === undefined ? modal.r.days : Number(v.days) }); return 'Saved.'; }}><${Field} type="check" name="on" label="Remind parents" value=${modal.r.enabled} />${RULES[modal.r.kind][1] && html`<${Field} label="Days" name="days" type="number" min=${RULES[modal.r.kind][2]} max="60" value=${modal.r.days} required hint=${RULES[modal.r.kind][1] + '.'} />`}<//>`}<//>`;
  }}<//>`;
}

function NewReminder({ children, today, onClose }) {
  const { centre, rooms, isManager } = useApp(), [who, setWho] = useState(isManager ? 'all' : 'child');
  return html`<${FormModal} title="New reminder" submit="Save reminder" onClose=${onClose} onSubmit=${async (v) => { await db.rpc('send_reminder', { p_centre: centre.id, p_title: v.title, p_body: v.body, p_due: v.due, p_show_from: v.from, p_room: orNull(v.room), p_child: orNull(v.child) }); return v.from > today ? `Saved. Parents see it from ${showDay(v.from, short)}.` : 'Saved. Parents can see it now.'; }}>
    ${isManager && html`<fieldset><legend>For</legend><div class="choices">${[['all', 'All families'], ['room', 'One room'], ['child', 'One child']].map(([k, t]) => html`<label key=${k}><input type="radio" name="who" value=${k} checked=${who === k} onChange=${() => setWho(k)} />${t}</label>`)}</div></fieldset>`}
    ${who === 'room' && html`<${Field} key="room" label="Room" name="room" type="select" required options=${[['', 'Choose a room'], ...rooms.map((r) => [r.id, r.name])]} />`}${who === 'child' && html`<${Field} key="child" label="Child" name="child" type="select" required options=${[['', 'Choose a child'], ...children.map((c) => [c.id, nameOf(c)])]} />`}
    <${Field} key="title" label="Reminder" name="title" required maxlength="120" hint="For example: Trip to the farm on Friday." /><${Field} key="body" label="What parents should do" name="body" type="area" required maxlength="1000" hint=${who === 'child' ? undefined : 'Many families will read this, so do not name children.'} />
    <div class="form" key="days"><${Field} label="The day it is for" name="due" type="date" min=${today} value=${addDays(today, 1)} required hint="It disappears after this day." /><${Field} label="Show from" name="from" type="date" min=${today} value=${today} required /></div><//>`;
}

function Message({ r, onClose }) {
  const { centre, me } = useApp(), to = waNumber(centre, r.phone);
  const [msg, setMsg] = useState(`Hello ${r.person}, a reminder from ${centre.name}. ${r.title}${r.day && r.kind === 'custom' ? ` (${showDay(r.day, short)})` : ''}. ${r.body} ${me.full_name}${centre.phone ? `, ${centre.phone}` : ''}`);
  return html`<${FormModal} title=${'Message ' + r.person} submit="Mark as sent" onClose=${onClose} onSubmit=${async (v) => { await db.rpc('log_messaged', { p_child: r.child_id, p_contact: r.contact_id, p_key: r.key, p_channel: v.channel }); return 'Saved.'; }}><div class="field"><label for="rmsg">Message</label><textarea id="rmsg" rows="6" value=${msg} onInput=${(e) => setMsg(e.target.value)}></textarea></div>
    <p>${to ? html`<a class="button" target="_blank" rel="noopener noreferrer" href=${`https://wa.me/${to}?text=${encodeURIComponent(msg)}`}>Open in WhatsApp</a> <a class="button" href=${`sms:+${to}?body=${encodeURIComponent(msg)}`}>Open in SMS</a>` : 'There is no phone number on file.'} ${to && html`<small>To <${Phone} n=${r.phone} /></small>`}</p>
    <p class="muted">Pikadon opens the message. You press send, then mark it as sent here.</p><${Field} label="Sent by" name="channel" type="select" options=${[['whatsapp', 'WhatsApp'], ['sms', 'SMS']]} /><//>`;
}

// The parent's list, at the top of every page of their app.
export function FamilyReminders({ many }) {
  const { toast } = useApp(), [all, setAll] = useState(false), data = useLoad(() => db.rpc('parent_reminders_now'), []);
  const seen = async (r) => { try { await db.rpc('parent_seen_reminder', { p_key: r.key }); } catch (e) { toast(e.message); } data.reload(); };
  if (data.error && !data.data) return html`<${Notice} tone="warn">Your reminders could not be loaded. <button class="link" onClick=${data.reload}>Try again</button><//>`;
  if (!data.data?.length) return null;
  const fresh = data.data.filter((r) => !r.seen), old = data.data.filter((r) => r.seen), text = (r) => html`<span><b>${r.title}</b>${many && r.kind !== 'custom' && !r.money ? html` <small>${r.child}</small>` : ''}${r.kind === 'custom' ? html`<br /><small>${showDay(r.day, short)}</small>` : ''}<br /><span class="pre">${r.body}</span></span>`;
  return html`<section class="panel flush reminders" aria-label="Reminders"><div class="panel-head"><h2>Reminders</h2>${fresh.length > 0 && html`<${Badge} tone="warn">${fresh.length} new<//>`}</div>${fresh.length > 0 && html`<ul class="todo">${(all ? fresh : fresh.slice(0, 2)).map((r) => html`<li key=${r.key} class=${r.kind === 'fee_late' ? 'late' : ''}>${text(r)}<button aria-label=${'Got it: ' + r.title} onClick=${() => seen(r)}>Got it</button></li>`)}</ul>`}${!all && fresh.length > 2 && html`<p class="pad"><button class="link" onClick=${() => setAll(true)}>Show ${fresh.length - 2} more</button></p>`}${old.length > 0 && html`<details class="pad"><summary>Seen (${old.length})</summary><ul class="todo tight">${old.map((r) => html`<li key=${r.key}>${text(r)}</li>`)}</ul></details>`}</section>`;
}
