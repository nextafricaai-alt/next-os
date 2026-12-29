import { useState, useEffect, useRef } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Field, FormModal, nameOf, showAt, showDay, dayIn } from '../ui.js';
import { db, selectIn } from '../db.js';
import { Face } from '../brand.js';
import { useDay } from '../day.js';
import { Timeline } from './log.js';

export const AREAS = { language: 'Language', gross_motor: 'Moving', fine_motor: 'Hands and fingers', social: 'Social and feelings', thinking: 'Thinking and learning' };
export const LEVELS = { achieved: ['Can do it', 'good'], emerging: ['Starting to', 'info'], not_yet: ['Not yet', ''] };

export function Parents({ part }) {
  const [tab, setTab] = useState(part || 'updates');
  const View = { updates: Updates, messages: Messages, photos: Photos, notices: Notices }[tab] || Updates;
  return html`<${Page} title="Parents"><${Tabs} label="Parents" value=${tab} onChange=${setTab} items=${[['updates', 'Daily updates'], ['messages', 'Messages'], ['photos', 'Photos'], ['notices', 'Notices']]} /><${View} /><//>`;
}

function Updates() {
  const { centre, rooms, memberName } = useApp();
  const day = useDay(centre);
  const sent = useLoad(() => db.select('daily_updates', { filters: [['centre_id', 'eq', centre.id], ['day', 'eq', dayIn(centre.timezone)]] }), [centre.id]);
  const [open, setOpen] = useState(null);
  return html`<${Loaded} of=${day}>${({ list }) => {
    const here = list.filter((c) => c.visit), of = (c) => sent.data?.find((u) => u.child_id === c.id), left = here.filter((c) => !of(c)).length;
    return html`<p class="muted lead">One short, true update for each child who came today. Aim to send by 17:30. The day's meals, naps and activities are added for you.</p>
      <${Panel} flush title=${here.length ? (left ? `${left} still to send` : 'All sent') : undefined}>${here.length ? html`<table class="cards"><thead><tr><th>Child</th><th>Parent app</th><th>Update</th><th></th></tr></thead><tbody>${here.map((c) => { const u = of(c), on = c.contacts.filter((k) => k.app_access); return html`<tr key=${c.id}>
        <td class="who"><${Face} name=${nameOf(c)} /><span class="name">${nameOf(c)}</span><small>${rooms.find((r) => r.id === c.room_id)?.name}</small></td><td>${on.length ? on.map((k) => k.full_name).join(', ') : html`<span class="muted">Nobody has access yet</span>`}</td>
        <td>${u ? html`<${Badge} tone="good">Sent ${showAt(centre.timezone, u.sent_at)}<//><small>${memberName(u.sent_by)}</small>` : html`<${Badge} tone="warn">Not sent<//>`}</td><td class="right"><button class=${u ? '' : 'primary'} onClick=${() => setOpen({ c, u })}>${u ? 'Edit' : 'Write update'}</button></td></tr>`; })}</tbody></table>` : html`<${Empty}>Nobody has signed in today.<//>`}<//>
      ${open && html`<${FormModal} title=${`${nameOf(open.c)}, today`} submit="Send update" onClose=${() => { setOpen(null); sent.reload(); }} onSubmit=${async (v) => { await db.rpc('send_update', { p_child: open.c.id, p_moment: v.moment, p_note: v.note, p_tomorrow: v.tomorrow }); return 'Sent. The parent can see it now.'; }}>
        <${Field} label="Today's moment" name="moment" type="area" required value=${open.u?.moment} hint="One specific thing you saw. If the day was hard, say so plainly and kindly." /><${Field} label="Anything else" name="note" type="area" rows="2" value=${open.u?.note} /><${Field} label="For tomorrow" name="tomorrow" value=${open.u?.tomorrow} hint="For example: please bring spare clothes." />
        <div><h3>From the daily log</h3><p class="muted">Parents also see this, except health and notes. Mention those above if the parent should know.</p><${Timeline} entries=${open.c.entries} memberName=${memberName} tz=${centre.timezone} /></div><//>`}`;
  }}<//>`;
}

function Messages() {
  const { centre } = useApp();
  const [open, setOpen] = useState(null);
  const data = useLoad(async () => {
    const [messages, children] = await Promise.all([db.select('messages', { filters: [['centre_id', 'eq', centre.id]], order: 'sent_at', desc: true, limit: 500 }), db.select('children', { filters: [['centre_id', 'eq', centre.id], ['status', 'eq', 'enrolled']], order: 'first_name' })]);
    const contacts = await selectIn('child_contacts', 'child_id', children.map((c) => c.id), { filters: [['app_access', 'eq', true]], order: 'full_name' });
    const threads = contacts.map((k) => { const m = messages.filter((x) => x.contact_id === k.id); return { ...k, child: children.find((c) => c.id === k.child_id), last: m[0], unread: m.filter((x) => !x.member_id && !x.read_at).length }; });
    return threads.sort((a, b) => (b.last?.sent_at || '').localeCompare(a.last?.sent_at || ''));
  }, [centre.id]);
  return html`<${Loaded} of=${data}>${(threads) => {
    const t = threads.find((x) => x.id === open);
    if (t) return html`<p><button class="link" onClick=${() => { setOpen(null); data.reload(); }}>All messages</button></p><${Thread} key=${t.id} title=${`${t.full_name}, about ${nameOf(t.child)}`} tz=${centre.timezone}
      load=${async () => { await db.rpc('mark_messages_read', { p_contact: t.id }); return (await db.select('messages', { filters: [['contact_id', 'eq', t.id]], order: 'sent_at', desc: true, limit: 200 })).reverse().map((m) => ({ ...m, mine: !!m.member_id, sender: m.sender_name })); }}
      send=${(body) => db.rpc('send_message', { p_contact: t.id, p_body: body })} hint="All staff at this centre can read this. For anything serious, call." />`;
    return html`<${Panel} flush>${threads.length ? html`<ul class="todo">${threads.map((x) => html`<li key=${x.id}><span><b>${x.full_name}</b>, about ${nameOf(x.child)} ${x.unread > 0 && html`<${Badge} tone="bad">${x.unread} new<//>`}<br /><small>${x.last ? `${showAt(centre.timezone, x.last.sent_at)}: ${x.last.body.slice(0, 90)}` : 'No messages yet'}</small></span><button onClick=${() => setOpen(x.id)}>Open</button></li>`)}</ul>`
      : html`<${Empty}>No parent has access yet. In a child's file, edit a parent and tick "Can use the parent app".<//>`}<//>`;
  }}<//>`;
}

export function Thread({ title, tz, load, send, hint }) {
  const data = useLoad(load, []);
  const [text, setText] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const end = useRef();
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [data.data?.length]);
  const go = async (e) => { e.preventDefault(); if (busy || !text.trim()) return; setBusy(true); try { await send(text.trim()); setText(''); setError(''); await data.reload(); } catch (x) { setError(x.message); } setBusy(false); };
  return html`<${Panel} title=${title}><${Loaded} of=${data}>${(list) => html`<div class="thread" role="log">${list.length ? list.map((m) => html`<div key=${m.id} class=${m.mine ? 'mine' : ''}><p class="pre">${m.body}</p><small>${m.sender}, ${showAt(tz, m.sent_at)}</small></div>`) : html`<${Empty}>No messages yet.<//>`}<span ref=${end}></span></div>`}<//>
    <form class="compose" onSubmit=${go}><textarea aria-label="Message" rows="2" maxlength="2000" placeholder="Write a message" value=${text} onInput=${(e) => setText(e.target.value)}></textarea><button class="primary" disabled=${busy || !text.trim()}>Send</button></form>${error && html`<${Notice} tone="bad">${error}<//>`}<p class="muted">${hint}</p><//>`;
}

// Shrinks the picture, which also removes the location a phone stores inside it.
async function shrink(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('This picture could not be read. Try a JPEG or PNG.'); });
  const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('This picture could not be read.'))), 'image/jpeg', 0.8));
}
export function Photo({ id, alt }) {
  const [src, set] = useState(null);
  useEffect(() => { let url, gone; db.photo.get(id).then((u) => { url = u; if (gone) { if (u) URL.revokeObjectURL(u); } else set(u || ''); }, () => gone || set('')); return () => { gone = true; if (url) URL.revokeObjectURL(url); }; }, [id]);
  return src ? html`<img src=${src} alt=${alt} />` : html`<div class="noimg">${src === null ? 'Loading…' : 'Picture not available'}</div>`;
}

function Photos() {
  const { centre, me, isManager, toast, memberName } = useApp();
  const [adding, setAdding] = useState(false), [picked, setPicked] = useState([]);
  const data = useLoad(async () => {
    const at = ['centre_id', 'eq', centre.id];
    const [photos, children] = await Promise.all([db.select('photos', { filters: [at], order: 'added_at', desc: true, limit: 60 }), db.select('children', { filters: [at], order: 'first_name' })]);
    const tags = await selectIn('photo_children', 'photo_id', photos.map((p) => p.id));
    return { children, photos: photos.map((p) => ({ ...p, kids: tags.filter((t) => t.photo_id === p.id).map((t) => children.find((c) => c.id === t.child_id)) })) };
  }, [centre.id]);
  const remove = async (p) => { if (!confirm('Remove this photo for everyone?')) return; try { await db.photo.remove(p.id); await db.rpc('remove_photo', { p_id: p.id }); toast('Removed.'); data.reload(); } catch (e) { toast(e.message); } };
  return html`<${Loaded} of=${data}>${({ children, photos }) => { const ok = children.filter((c) => c.status === 'enrolled' && c.photo_consent), no = children.filter((c) => c.status === 'enrolled' && !c.photo_consent); return html`
    <${Panel} title="Photos" actions=${html`<button class="primary" onClick=${() => { setPicked([]); setAdding(true); }}>Add photo</button>`}>${no.length > 0 && html`<${Notice} tone="warn"><b>No photos of:</b> ${no.map(nameOf).join(', ')}. Their parents have not agreed.<//>`}
      ${photos.length ? html`<div class="photos">${photos.map((p) => html`<figure key=${p.id}><${Photo} id=${p.id} alt=${p.caption || 'Photo of ' + p.kids.map(nameOf).join(', ')} /><figcaption>${p.caption && html`<b>${p.caption}</b><br />`}${p.kids.map(nameOf).join(', ')}<small>${showDay(p.day)}, ${memberName(p.added_by)}</small>${p.kids.some((c) => !c?.photo_consent) && html`<${Badge} tone="bad">Hidden: consent withdrawn<//> `}${(isManager || p.added_by === me.id) && html`<button class="link" onClick=${() => remove(p)}>Remove</button>`}</figcaption></figure>`)}</div>` : html`<${Empty}>No photos yet.<//>`}<//>
    ${adding && html`<${FormModal} title="Add photo" submit="Share with parents" onClose=${() => { setAdding(false); data.reload(); }} onSubmit=${async (v) => {
        const file = document.getElementById('photofile').files[0];
        if (!file) throw new Error('Choose a picture.');
        if (!picked.length) throw new Error('Tick every child in the photo.');
        const blob = await shrink(file), row = await db.rpc('add_photo', { p_children: picked, p_caption: v.caption });
        try { await db.photo.add(row.id, blob); } catch (e) { await db.rpc('remove_photo', { p_id: row.id }).catch(() => {}); throw e; }
        return 'Shared.';
      }}><div class="field"><label for="photofile">Picture</label><input id="photofile" type="file" accept="image/*" required /></div>
      <fieldset><legend>Every child in the photo</legend><div class="choices">${ok.map((c) => html`<label key=${c.id}><input type="checkbox" checked=${picked.includes(c.id)} onChange=${() => setPicked((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]))} />${nameOf(c)}</label>`)}</div></fieldset>
      <${Field} label="Caption" name="caption" /><p class="muted">If a child who is not listed is in the picture, do not share it: their parent has not agreed.</p><//>`}`; }}<//>`;
}

function Notices() {
  const { centre, isManager, memberName, toast } = useApp();
  const [adding, setAdding] = useState(false);
  const data = useLoad(() => db.select('notices', { filters: [['centre_id', 'eq', centre.id], ['removed_at', 'is_null']], order: 'sent_at', desc: true, limit: 50 }), [centre.id]);
  return html`<${Panel} title="Notices to all parents" flush actions=${isManager && html`<button class="primary" onClick=${() => setAdding(true)}>Send notice</button>`}><${Loaded} of=${data}>${(list) => list.length ? html`<ul class="todo">${list.map((n) => html`<li key=${n.id}><span><b>${n.title}</b><br /><span class="pre">${n.body}</span><br /><small>${showAt(centre.timezone, n.sent_at)}, ${memberName(n.sent_by)}</small></span>
    ${isManager && html`<button onClick=${async () => { if (!confirm('Remove this notice?')) return; try { await db.rpc('remove_notice', { p_id: n.id }); data.reload(); } catch (e) { toast(e.message); } }}>Remove</button>`}</li>`)}</ul>` : html`<${Empty}>No notices.<//>`}<//><//>
    ${adding && html`<${FormModal} title="Send notice" submit="Send to all parents" onClose=${() => { setAdding(false); data.reload(); }} onSubmit=${async (v) => { await db.rpc('send_notice', { p_centre: centre.id, p_title: v.title, p_body: v.body }); return 'Sent.'; }}><${Notice} tone="warn">Parents see this when they open Pikadon. In an emergency, call first, starting with the parents of any child involved.<//><${Field} label="Title" name="title" required /><${Field} label="Message" name="body" type="area" rows="5" required hint="Do not name children." /><//>`}`;
}

// The Milestones section of a child's file.
export function ChildMilestones({ child, its }) {
  const { me, isManager, memberName, toast } = useApp();
  const [modal, setModal] = useState(null);
  const today = dayIn(its.timezone), mine = [['child_id', 'eq', child.id]];
  const data = useLoad(async () => { const [list, concerns] = await Promise.all([db.select('milestones', { filters: mine, order: 'observed_on', desc: true }), db.select('concerns', { filters: mine, order: 'raised_at', desc: true })]); return { list, concerns }; }, [child.id]);
  const close = () => { setModal(null); data.reload(); };
  return html`<${Loaded} of=${data}>${({ list, concerns }) => html`<${Panel} title="Milestones" flush actions=${html`<button onClick=${() => setModal({ type: 'concern' })}>Raise concern</button><button class="primary" onClick=${() => setModal({ type: 'add' })}>Record milestone</button>`}>
      ${list.length ? html`<table class="cards"><thead><tr><th>Skill</th><th>Area</th><th>Level</th><th>What was seen</th><th></th></tr></thead><tbody>${list.map((m) => html`<tr key=${m.id}><td><span class="name">${m.skill}</span><small>${showDay(m.observed_on)}, ${memberName(m.recorded_by)}</small></td><td>${AREAS[m.area]}</td><td><${Badge} tone=${LEVELS[m.status][1]}>${LEVELS[m.status][0]}<//>${m.status === 'not_yet' && html`<small>Not shown to parents</small>`}</td><td>${m.evidence}</td>
        <td class="right">${(isManager || m.recorded_by === me.id) && html`<button onClick=${async () => { if (!confirm('Remove this record?')) return; try { await db.rpc('remove_milestone', { p_id: m.id }); data.reload(); } catch (e) { toast(e.message); } }}>Remove</button>`}</td></tr>`)}</tbody></table>` : html`<${Empty}>Nothing recorded yet. Assess at entry, then every term.<//>`}<//>
    ${concerns.length > 0 && html`<${Panel} title="Concerns (never shown to parents in the app)" flush><ul class="todo">${concerns.map((c) => html`<li key=${c.id}><span>${c.observation}<br /><small>${memberName(c.raised_by)}, ${showAt(its.timezone, c.raised_at)}</small>${c.parent_told_on && html`<br />Spoke to the parent on ${showDay(c.parent_told_on)}. ${c.next_step}`}</span>${c.parent_told_on ? html`<${Badge} tone="good">Discussed<//>` : isManager ? html`<button onClick=${() => setModal({ type: 'settle', c })}>Record talk with parent</button>` : html`<${Badge} tone="warn">With the manager<//>`}</li>`)}</ul><//>`}
    ${modal?.type === 'add' && html`<${FormModal} title="Record milestone" onClose=${close} onSubmit=${async (v) => { await db.rpc('record_milestone', { p_child: child.id, p_area: v.area, p_skill: v.skill, p_status: v.status, p_evidence: v.seen, p_day: v.day }); return 'Saved.'; }}><div class="form"><${Field} label="Area" name="area" type="select" options=${Object.entries(AREAS)} /><${Field} label="Level" name="status" type="select" options=${Object.entries(LEVELS).map(([k, [t]]) => [k, t])} hint="Parents do not see 'Not yet'." />
      <${Field} label="Skill" name="skill" required wide hint="For example: puts two words together, climbs stairs, shares a toy." /><${Field} label="What you saw" name="seen" type="area" required wide /><${Field} label="Date" name="day" type="date" max=${today} value=${today} required /></div><//>`}
    ${modal?.type === 'concern' && html`<${FormModal} title="Raise concern" submit="Send to the manager" onClose=${close} onSubmit=${async (v) => { await db.rpc('raise_concern', { p_child: child.id, p_observation: v.what }); return 'Saved. The manager will see it.'; }}><${Field} label="What have you observed?" name="what" type="area" rows="4" required hint="What you saw, not a diagnosis. For a safeguarding worry, report an incident instead." /><//>`}
    ${modal?.type === 'settle' && html`<${FormModal} title="Talk with the parent" onClose=${close} onSubmit=${async (v) => { await db.rpc('settle_concern', { p_id: modal.c.id, p_told_on: v.day, p_next_step: v.next }); return 'Saved.'; }}><p>${modal.c.observation}</p><${Field} label="Spoke on" name="day" type="date" max=${today} value=${today} required hint="In person or by phone, never only by message." /><${Field} label="Agreed next step" name="next" type="area" required /><//>`}`}<//>`;
}
