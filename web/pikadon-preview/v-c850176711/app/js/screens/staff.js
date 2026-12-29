import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Field, FormModal, dayIn, timeIn, showDay, showAt, addDays, weekday, toIso, orNull, DAYS } from '../ui.js';
import { db } from '../db.js';

const LEAVE = { annual: 'Annual', sick: 'Sick', unpaid: 'Unpaid', other: 'Other' };
const LSTATE = { pending: ['Waiting', 'warn'], approved: ['Approved', 'good'], declined: ['Declined', 'bad'], cancelled: ['Cancelled', ''] };
const hm = (t) => t.slice(0, 5), mins = (t) => t.slice(0, 2) * 60 + +t.slice(3, 5);
export const mondayOf = (d) => addDays(d, 1 - weekday(d));
const range = (a, b) => (a === b ? showDay(a) : `${showDay(a, { day: 'numeric', month: 'short' })} to ${showDay(b)}`);
const weekName = (w) => `${showDay(w, { day: 'numeric', month: 'short' })} to ${showDay(addDays(w, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`;
const Weeks = ({ week, set }) => html`<div class="filters"><button onClick=${() => set(addDays(week, -7))}>Earlier</button><button onClick=${() => set(addDays(week, 7))}>Later</button><b class="weekname">${weekName(week)}</b></div>`;

export function Staffing({ part }) {
  const { isManager } = useApp();
  const [tab, setTab] = useState(part || (isManager ? 'rota' : 'me'));
  const items = [['me', 'My work'], ['rota', 'Rota'], ...(isManager ? [['leave', 'Leave'], ['hours', 'Hours and payroll']] : [])];
  const View = { me: MyWork, rota: Rota, leave: isManager && Leave, hours: isManager && Hours }[tab] || MyWork;
  return html`<${Page} title="Staff"><${Tabs} label="Staff" value=${tab} onChange=${setTab} items=${items} /><${View} /><//>`;
}

// Clock in, clock out, or change room. Also shown on Today.
export function Clock({ onChange }) {
  const { centre, rooms, me, toast } = useApp();
  const data = useLoad(async () => (await db.select('time_entries', { filters: [['member_id', 'eq', me.id], ['clock_out', 'is_null']] }))[0] || {}, [me.id]);
  const [room, setRoom] = useState('');
  const act = async (name, args, said) => { try { await db.rpc(name, args); toast(said); } catch (e) { toast(e.message); } await data.reload(); onChange?.(); };
  const pick = (value, on) => html`<select aria-label="Room you are working in" value=${value || ''} onChange=${on}><option value="">Not in a room</option>${rooms.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select>`;
  return html`<${Loaded} of=${data}>${(t) => html`<div class="clock">${t.id ? html`<span><${Badge} tone="good">On duty since ${timeIn(centre.timezone, t.clock_in)}<//></span>${t.centre_id === centre.id && pick(t.room_id, (e) => act('move_room', { p_room: e.target.value || null }, 'Room changed.'))}<button onClick=${() => act('clock_out', {}, 'Clocked out.')}>Clock out</button>`
    : html`<span>You are not clocked in.</span>${pick(room, (e) => setRoom(e.target.value))}<button class="primary" onClick=${() => act('clock_in', { p_centre: centre.id, p_room: room || null }, 'Clocked in.')}>Clock in</button>`}</div>`}<//>`;
}

function MyWork() {
  const { centre, me, toast } = useApp();
  const today = dayIn(centre.timezone), week = mondayOf(today);
  const [asking, setAsking] = useState(false);
  const data = useLoad(async () => { const mine = ['member_id', 'eq', me.id]; const [shifts, leave] = await Promise.all([db.select('shifts', { filters: [mine, ['day', 'gte', today], ['day', 'lte', addDays(week, 13)]], order: 'day' }), db.select('leave_requests', { filters: [mine], order: 'from_day', desc: true, limit: 20 })]); return { shifts: shifts.filter((s) => s.published_at), leave }; }, [me.id]);
  const act = (fn, said) => async () => { try { await fn(); toast(said); } catch (e) { toast(e.message); } data.reload(); };
  return html`<${Panel} title="Now"><${Clock} /><p class="muted">Clock out for lunch and in again after. Pay is worked out from these times.</p><//><${Loaded} of=${data}>${({ shifts, leave }) => { const toConfirm = shifts.filter((s) => !s.confirmed_at); return html`
    <${Panel} title="My shifts" flush actions=${toConfirm.length > 0 && html`<button class="primary" onClick=${act(async () => { await db.rpc('confirm_shifts', { p_week: week }); await db.rpc('confirm_shifts', { p_week: addDays(week, 7) }); }, 'Confirmed.')}>Confirm ${toConfirm.length} shift${toConfirm.length > 1 ? 's' : ''}</button>`}>${shifts.length ? html`<ul class="todo">${shifts.map((s) => html`<li key=${s.id}><span><b>${showDay(s.day, { weekday: 'short', day: 'numeric', month: 'short' })}</b> ${hm(s.starts_at)} to ${hm(s.ends_at)}${s.on_call ? ', on call' : ''}</span><${Badge} tone=${s.confirmed_at ? 'good' : 'warn'}>${s.confirmed_at ? 'Confirmed' : 'Not confirmed'}<//></li>`)}</ul>` : html`<${Empty}>No published shifts this week or next.<//>`}<//>
    <${Panel} title="My leave" flush actions=${html`<button onClick=${() => setAsking(true)}>Ask for leave</button>`}>${leave.length ? html`<ul class="todo">${leave.map((l) => html`<li key=${l.id}><span><b>${LEAVE[l.kind]}</b>, ${range(l.from_day, l.to_day)}${l.decision_note ? html`<br /><small>${l.decision_note}</small>` : ''}</span><span class="actions"><${Badge} tone=${LSTATE[l.status][1]}>${LSTATE[l.status][0]}<//>${(l.status === 'pending' || (l.status === 'approved' && l.from_day > today)) && html`<button onClick=${act(() => db.rpc('cancel_leave', { p_id: l.id }), 'Cancelled.')}>Cancel</button>`}</span></li>`)}</ul>` : html`<${Empty}>No leave.<//>`}<//>`; }}<//>
    ${asking && html`<${LeaveForm} today=${today} onClose=${() => { setAsking(false); data.reload(); }} />`}`;
}

function LeaveForm({ today, people, onClose }) {
  const { centre } = useApp();
  return html`<${FormModal} title=${people ? 'Record leave' : 'Ask for leave'} submit=${people ? 'Save as waiting' : 'Send to the manager'} onClose=${onClose} onSubmit=${async (v) => { await db.rpc('request_leave', { p_centre: centre.id, p_kind: v.kind, p_from: v.from, p_to: v.to, p_note: v.note, ...(people ? { p_member: v.who } : {}) }); return 'Saved. A manager must now decide.'; }}>
    ${people && html`<${Field} label="Who" name="who" type="select" options=${people.map((p) => [p.id, p.full_name])} />`}<${Field} label="Type" name="kind" type="select" options=${Object.entries(LEAVE)} hint="Annual leave needs 14 days' notice." /><div class="form"><${Field} label="First day" name="from" type="date" value=${today} required /><${Field} label="Last day" name="to" type="date" value=${today} required /></div><${Field} label="Note" name="note" hint="Do not write medical details here." /><//>`;
}

// Fewest people on shift at any time while the centre is open, against what the expected children need.
export function cover(centre, rooms, children, shifts, day) {
  const due = children.filter((c) => c.attend_days.includes(weekday(day)) && (!c.start_date || c.start_date <= day));
  const need = rooms.reduce((n, r) => n + Math.ceil(due.filter((c) => c.room_id === r.id).length / r.children_per_staff), 0);
  let low = Infinity, at = '';
  for (let t = mins(centre.opens_at); t < mins(centre.closes_at); t += 30) {
    const n = shifts.filter((s) => s.day === day && !s.on_call && mins(s.starts_at) <= t && mins(s.ends_at) > t).length;
    if (n < low) { low = n; at = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }
  }
  return { need, low, at, short: low < need };
}

function Rota() {
  const { centre, rooms, members, isManager, toast } = useApp();
  const today = dayIn(centre.timezone);
  const [week, setWeek] = useState(mondayOf(today)), [edit, setEdit] = useState(null);
  const days = DAYS.map((_, i) => addDays(week, i));
  const data = useLoad(async () => {
    const at = ['centre_id', 'eq', centre.id];
    const [shifts, children, leave] = await Promise.all([db.select('shifts', { filters: [at, ['day', 'gte', week], ['day', 'lte', addDays(week, 6)]], order: 'starts_at' }), db.select('children', { filters: [at, ['status', 'eq', 'enrolled']] }),
      db.select('leave_requests', { filters: [at, ['status', 'eq', 'approved'], ['from_day', 'lte', addDays(week, 6)], ['to_day', 'gte', week]] })]);
    return { shifts, children, leave };
  }, [centre.id, week]);
  const people = members.filter((p) => p.active && (!p.centre_id || p.centre_id === centre.id));
  const run = async (fn, said) => { try { const r = await fn(); toast(typeof said === 'function' ? said(r) : said); } catch (e) { toast(e.message); } data.reload(); };
  return html`<${Weeks} week=${week} set=${setWeek} /><${Loaded} of=${data}>${({ shifts, children, leave }) => { const drafts = shifts.filter((s) => !s.published_at), shown = people.filter((p) => p.role !== 'owner' || shifts.some((s) => s.member_id === p.id)); return html`
    ${isManager && html`<div class="actions rotabar"><button class="primary" disabled=${!drafts.length} onClick=${() => run(() => db.rpc('publish_rota', { p_centre: centre.id, p_week: week }), 'Published. Staff can now confirm.')}>Publish${drafts.length ? ` ${drafts.length} change${drafts.length > 1 ? 's' : ''}` : ''}</button>
      <button disabled=${!shifts.length} onClick=${() => run(() => db.rpc('copy_week', { p_centre: centre.id, p_from: week, p_to: addDays(week, 7) }), (r) => { setWeek(addDays(week, 7)); return `${r.copied} copied to next week.${r.skipped.length ? ` Skipped: ${r.skipped.join(' ')}` : ''}`; })}>Copy to next week</button><span class="muted">Publish by Friday 16:00 for the week after.</span></div>`}
    <${Panel} flush><div class="scroll"><table class="cards rota"><thead><tr><th>Name</th>${days.map((d, i) => html`<th class=${d === today ? 'now' : ''}>${DAYS[i]} ${+d.slice(8)}</th>`)}</tr></thead><tbody>
      ${isManager && html`<tr class="cover"><td><b>Cover</b></td>${days.map((d, i) => { const c = cover(centre, rooms, children, shifts, d); return html`<td data-l=${DAYS[i]}>${c.need === 0 ? html`<span class="muted">None due</span>` : html`<${Badge} tone=${c.short ? 'bad' : 'good'}>${c.low} of ${c.need}<//>${c.short && html`<small>lowest at ${c.at}</small>`}`}</td>`; })}</tr>`}
      ${shown.map((p) => html`<tr key=${p.id}><td><span class="name">${p.full_name}</span><small>${+shifts.filter((s) => s.member_id === p.id && !s.on_call).reduce((n, s) => n + (mins(s.ends_at) - mins(s.starts_at)) / 60, 0).toFixed(1)} h</small></td>${days.map((d, i) => { const mine = shifts.filter((s) => s.member_id === p.id && s.day === d), off = leave.some((l) => l.member_id === p.id && l.from_day <= d && l.to_day >= d); return html`<td key=${d} data-l=${DAYS[i]}>
        ${off && html`<${Badge}>Leave<//>`}${mine.map((s) => { const body = html`${hm(s.starts_at)}–${hm(s.ends_at)}${s.on_call ? ' on call' : ''}${s.room_id ? html`<small>${rooms.find((r) => r.id === s.room_id)?.name || ''}</small>` : ''}`; return isManager && d >= today ? html`<button key=${s.id} class=${'shift' + (s.published_at ? '' : ' draft')} title=${s.published_at ? (s.confirmed_at ? 'Confirmed' : 'Not confirmed yet') : 'Not published yet'} onClick=${() => setEdit({ s, p, d })}>${body}</button>` : html`<div key=${s.id}>${body}</div>`; })}
        ${isManager && !off && d >= today && !mine.length && html`<button class="link addshift" aria-label=${`Add shift for ${p.full_name} on ${showDay(d)}`} onClick=${() => setEdit({ p, d })}>Add</button>`}</td>`; })}</tr>`)}</tbody></table></div><//>
    ${isManager && html`<p class="muted">Cover shows the fewest people on shift at any time while open, against the number the expected children need. Dashed shifts are not published yet.</p>`}`; }}<//>
    ${edit && html`<${FormModal} title=${`${edit.p.full_name}, ${showDay(edit.d, { weekday: 'long', day: 'numeric', month: 'long' })}`} submit="Save shift" onClose=${() => { setEdit(null); data.reload(); }} onSubmit=${async (v) => { if (v.remove) { await db.rpc('delete_shift', { p_id: edit.s.id }); return 'Shift removed.'; } await db.rpc('save_shift', { p_centre: centre.id, p_member: v.who, p_day: edit.d, p_starts: v.from, p_ends: v.to, p_room: orNull(v.room), p_on_call: v.call, p_id: edit.s?.id || null }); return 'Saved. Publish when the week is ready.'; }}>
      <${Field} label="Who" name="who" type="select" value=${edit.p.id} options=${people.map((p) => [p.id, p.full_name])} /><div class="form"><${Field} label="Starts" name="from" type="time" value=${edit.s ? hm(edit.s.starts_at) : '07:30'} required /><${Field} label="Ends" name="to" type="time" value=${edit.s ? hm(edit.s.ends_at) : '15:30'} required /></div>
      <${Field} label="Room" name="room" type="select" value=${edit.s?.room_id} options=${[['', 'Any room'], ...rooms.map((r) => [r.id, r.name])]} /><${Field} type="check" name="call" label="On call only" value=${edit.s?.on_call} />${edit.s && html`<${Field} type="check" name="remove" label="Remove this shift" />`}<//>`}`;
}

function Leave() {
  const { centre, members, memberName, me } = useApp();
  const today = dayIn(centre.timezone), [modal, setModal] = useState(null);
  const data = useLoad(async () => { const list = await db.select('leave_requests', { filters: [['centre_id', 'eq', centre.id]], order: 'from_day', desc: true, limit: 200 }); const flags = {}; for (const l of list.filter((x) => x.status === 'pending')) flags[l.id] = await db.rpc('leave_flags', { p_id: l.id }); return { list, flags }; }, [centre.id]);
  const close = () => { setModal(null); data.reload(); };
  return html`<${Loaded} of=${data}>${({ list, flags }) => { const row = (l) => html`<tr key=${l.id}><td><span class="name">${memberName(l.member_id)}</span></td><td>${LEAVE[l.kind]}</td><td>${range(l.from_day, l.to_day)}${l.note && html`<small>${l.note}</small>`}</td><td><${Badge} tone=${LSTATE[l.status][1]}>${LSTATE[l.status][0]}<//>${(flags[l.id] || []).map((f) => html`<small>${f}</small>`)}${l.decision_note && html`<small>${l.decision_note}</small>`}</td>
      <td class="right">${l.status === 'pending' && (l.member_id !== me.id || me.role === 'owner') ? html`<button class="primary" onClick=${() => setModal({ l, flags: flags[l.id] })}>Decide</button>` : ''}</td></tr>`; const wait = list.filter((l) => l.status === 'pending'), rest = list.filter((l) => l.status !== 'pending' && l.to_day >= addDays(today, -90)); return html`
    <${Panel} title="Waiting for a decision" flush actions=${html`<button onClick=${() => setModal({ add: true })}>Record leave</button>`}>${wait.length ? html`<table class="cards"><tbody>${wait.map(row)}</tbody></table>` : html`<${Empty}>Nothing waiting.<//>`}<//>
    <${Panel} title="Decided" flush>${rest.length ? html`<table class="cards"><tbody>${rest.map(row)}</tbody></table>` : html`<${Empty}>None in the last 90 days.<//>`}<//>`; }}<//>
    ${modal?.add && html`<${LeaveForm} today=${today} people=${members.filter((p) => p.active && (!p.centre_id || p.centre_id === centre.id))} onClose=${close} />`}
    ${modal?.l && html`<${FormModal} title=${`Leave for ${memberName(modal.l.member_id)}`} submit="Save decision" onClose=${close} onSubmit=${async (v) => { await db.rpc('decide_leave', { p_id: modal.l.id, p_approve: v.yes === 'yes', p_note: v.note }); return v.yes === 'yes' ? 'Approved. Their shifts on those days are now open.' : 'Declined.'; }}><p>${LEAVE[modal.l.kind]}, ${range(modal.l.from_day, modal.l.to_day)}</p>${modal.flags?.length > 0 && html`<${Notice} tone="warn">${modal.flags.join('. ')}. Give a reason if you approve anyway.<//>`}
      <${Field} label="Decision" name="yes" type="select" options=${[['yes', 'Approve'], ['no', 'Decline']]} /><${Field} label="Reason or note" name="note" /><//>`}`;
}

const cell = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) && isNaN(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
export function download(name, rows) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function Hours() {
  const { centre, me, members, memberName, toast } = useApp();
  const tz = centre.timezone, today = dayIn(tz);
  const [week, setWeek] = useState(mondayOf(today)), [from, setFrom] = useState(today.slice(0, 8) + '01'), [to, setTo] = useState(today), [edit, setEdit] = useState(null);
  const times = useLoad(async () => { const at = ['centre_id', 'eq', centre.id]; const [list, locks] = await Promise.all([db.select('time_entries', { filters: [at, ['day', 'gte', week], ['day', 'lte', addDays(week, 6)]], order: 'clock_in' }), db.select('timesheet_locks', { filters: [at, ['week', 'eq', week]] })]); return { list, lock: locks[0] }; }, [centre.id, week]);
  const pay = useLoad(async () => { const at = ['centre_id', 'eq', centre.id]; const [rows, locks] = await Promise.all([db.rpc('payroll_inputs', { p_centre: centre.id, p_from: from, p_to: to }), db.select('timesheet_locks', { filters: [at, ['week', 'gte', mondayOf(from)], ['week', 'lte', to]] })]); let open = 0; for (let w = mondayOf(from); w <= to; w = addDays(w, 7)) if (!locks.some((l) => l.week === w)) open++; return { rows, open }; }, [centre.id, from, to]);
  const run = async (fn, said) => { try { await fn(); toast(said); } catch (e) { toast(e.message); } times.reload(); pay.reload(); };
  const COLS = [['full_name', 'Name'], ['worked', 'Hours worked'], ['rostered', 'Hours rostered'], ['annual', 'Annual leave days'], ['sick', 'Sick days'], ['unpaid', 'Unpaid leave days'], ['other', 'Other leave days']];
  return html`<${Weeks} week=${week} set=${setWeek} /><${Loaded} of=${times}>${({ list, lock }) => html`<${Panel} title="Hours worked this week" flush actions=${lock ? html`<${Badge} tone="good">Locked by ${memberName(lock.locked_by)}<//>${me.role === 'owner' && html`<button onClick=${() => run(() => db.rpc('unlock_week', { p_centre: centre.id, p_week: week }), 'Unlocked.')}>Unlock</button>`}` : html`<button onClick=${() => setEdit({})}>Add hours</button><button class="primary" disabled=${addDays(week, 6) > today} onClick=${() => confirm('Lock this week? This approves the hours, including any extra time.') && run(() => db.rpc('lock_week', { p_centre: centre.id, p_week: week }), 'Locked.')}>Lock week</button>`}>
      ${list.length ? html`<table class="cards"><thead><tr><th>Day</th><th>Name</th><th>Times</th><th class="num">Hours</th><th></th></tr></thead><tbody>${list.map((t) => html`<tr key=${t.id}><td class="nowrap">${showDay(t.day, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>${memberName(t.member_id)}</td><td>${timeIn(tz, t.clock_in)} to ${t.clock_out ? timeIn(tz, t.clock_out) : html`<${Badge} tone=${t.day < today ? 'bad' : 'good'}>${t.day < today ? 'Never clocked out' : 'On duty'}<//>`}${t.correction_reason && html`<small>Corrected by ${memberName(t.corrected_by)}: ${t.correction_reason}</small>`}</td>
        <td class="num" data-l="Hours">${t.clock_out ? ((Date.parse(t.clock_out) - Date.parse(t.clock_in)) / 36e5).toFixed(2) : ''}</td><td class="right">${!lock && (t.member_id !== me.id || me.role === 'owner') && html`<button onClick=${() => setEdit(t)}>Correct</button>`}</td></tr>`)}</tbody></table>` : html`<${Empty}>Nobody clocked in this week.<//>`}<//>`}<//>
    <${Panel} title="For payroll" flush actions=${html`<input type="date" aria-label="From" value=${from} onChange=${(e) => e.target.value && setFrom(e.target.value)} /><input type="date" aria-label="To" value=${to} onChange=${(e) => e.target.value && setTo(e.target.value)} />`}><${Loaded} of=${pay}>${({ rows, open }) => html`
      ${open > 0 && html`<p class="pad"><${Badge} tone="warn">${open} week${open > 1 ? 's' : ''} in this period not locked yet<//></p>`}<table class="cards"><thead><tr>${COLS.map(([, t], i) => html`<th class=${i ? 'num' : ''}>${t}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr key=${r.member_id}>${COLS.map(([k, t], i) => html`<td class=${i ? 'num' : 'name'} data-l=${i ? t : undefined}>${r[k]}</td>`)}</tr>`)}</tbody></table>
      <p class="pad"><button onClick=${() => download(`payroll-${centre.code}-${from}-to-${to}.csv`, [COLS.map(([, t]) => t), ...rows.map((r) => COLS.map(([k]) => r[k]))])}>Download for Excel</button></p><p class="pad muted">Pikadon gives hours and leave only. It does not work out pay, tax or NSSF.</p>`}<//><//>
    ${edit && html`<${FormModal} title=${edit.id ? `Correct hours: ${memberName(edit.member_id)}` : 'Add hours'} onClose=${() => { setEdit(null); times.reload(); pay.reload(); }} onSubmit=${async (v) => { await db.rpc('correct_time', { p_centre: centre.id, p_member: edit.member_id || v.who, p_in: toIso(tz, v.day, v.from), p_out: toIso(tz, v.day, v.to), p_reason: v.why, p_id: edit.id || null }); return 'Saved.'; }}>
      ${!edit.id && html`<${Field} label="Who" name="who" type="select" options=${members.filter((p) => p.active && (p.id !== me.id || me.role === 'owner') && (!p.centre_id || p.centre_id === centre.id)).map((p) => [p.id, p.full_name])} />`}<${Field} label="Day" name="day" type="date" max=${today} value=${edit.day || today} required /><div class="form"><${Field} label="In" name="from" type="time" value=${edit.id ? timeIn(tz, edit.clock_in) : ''} required /><${Field} label="Out" name="to" type="time" value=${timeIn(tz, edit.clock_out)} required /></div><${Field} label="Reason" name="why" required /><//>`}`;
}
