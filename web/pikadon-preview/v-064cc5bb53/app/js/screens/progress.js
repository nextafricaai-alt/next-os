// Children's progress: the centre's page, the section in a child's file, and what the parent sees.
import { useState } from '../../vendor/preact-htm.js';
import { html, useApp, Page, Panel, Loaded, useLoad, Tabs, Badge, Empty, Notice, Field, FormModal, age, dayIn, showDay, addDays } from '../ui.js';
import { db } from '../db.js';
import { Face } from '../brand.js';
import { AREAS, ChildMilestones } from './parents.js';
import { Paper } from './money.js';

const CHECK_EVERY = 90;                                    // days before a child shows as due for a check
const MARKS = [['achieved', 'Can do it'], ['emerging', 'Starting to'], ['not_yet', 'Not yet']];
const short = { day: 'numeric', month: 'short' };
const daysAgo = (day, today) => Math.round((Date.parse(today) - Date.parse(day)) / 864e5);

export function Meter({ can, starting, total, label }) {
  const part = (n) => ({ width: `${total ? (n / total) * 100 : 0}%` });
  return html`<div class="meter"><div class="meter-top"><span>${label}</span><b>${can} of ${total}${starting ? `, ${starting} starting` : ''}</b></div><div class="track" aria-hidden="true">${can > 0 && html`<i class="in" style=${part(can)}></i>`}${starting > 0 && html`<i class="out" style=${part(starting)}></i>`}</div></div>`;
}
const byArea = (skills) => Object.entries(AREAS).map(([k, t]) => [k, t, skills.filter((s) => s.area === k)]).filter(([, , l]) => l.length);
const Areas = ({ skills }) => html`<div class="meters">${byArea(skills).map(([k, t, l]) => html`<${Meter} key=${k} label=${t} total=${l.length} can=${l.filter((s) => s.status === 'achieved').length} starting=${l.filter((s) => s.status === 'emerging').length} />`)}</div><p class="key"><span><i class="in"></i>Can do it</span><span><i class="out"></i>Starting to</span></p>`;

// Columns by month, with one or two series.
export function Columns({ rows, series, text, headline, label }) {
  const [on, setOn] = useState(null), top = Math.max(1, ...rows.flatMap((r) => series.map((s) => r[s.key]))), r = on === null ? null : rows[on];
  return html`<figure class="bars"><figcaption><p>${r ? html`<b>${showDay(r.month, { month: 'long', year: 'numeric' })}:</b> ${series.map((s) => `${s.label ? s.label + ' ' : ''}${text(r[s.key])}`).join(', ')}` : headline}</p></figcaption>
    <div class="plot wide-plot" role="img" aria-label=${label} onMouseLeave=${() => setOn(null)}>${rows.map((x, i) => html`<div key=${x.month} class=${'col' + (on === i ? ' on' : '')} onMouseEnter=${() => setOn(i)} onClick=${() => setOn(i)}>${series.map((s) => html`<span class=${'bar ' + s.tone} style=${{ height: `${(x[s.key] / top) * 100}%` }}></span>`)}</div>`)}</div>
    <div class="axis" aria-hidden="true">${rows.map((x) => html`<span key=${x.month}>${showDay(x.month, { month: 'short' })}</span>`)}</div>
    ${series.length > 1 && html`<p class="key">${series.map((s) => html`<span><i class=${s.tone}></i>${s.label}</span>`)}</p>`}</figure>`;
}

// ── The centre's page ──
export function Progress({ part }) {
  const { centre, rooms } = useApp();
  const [tab, setTab] = useState(part || 'children'), [room, setRoom] = useState(''), today = dayIn(centre.timezone);
  const data = useLoad(() => db.rpc('progress_overview', { p_centre: centre.id }), [centre.id]);
  return html`<${Page} title="Progress" sub="What each child can do now, and what comes next."><${Tabs} label="Progress" value=${tab} onChange=${setTab} items=${[['children', 'Children'], ['skills', 'Skills list']]} />
    ${tab === 'skills' ? html`<${Skills} />` : html`<${Loaded} of=${data}>${(all) => {
      const due = (c) => !c.last_seen || daysAgo(c.last_seen, today) > CHECK_EVERY, list = all.filter((c) => !room || c.room_id === room).sort((a, b) => due(b) - due(a) || (a.last_seen || '').localeCompare(b.last_seen || ''));
      return html`<div class="stats four"><div><b>${all.filter(due).length}</b><span>Due for a check</span></div><div><b>${all.reduce((n, c) => n + c.goals, 0)}</b><span>Goals in progress</span></div><div><b>${all.reduce((n, c) => n + c.goals_late, 0)}</b><span>Goals past their date</span></div><div><b>${all.filter((c) => c.last_report && daysAgo(c.last_report, today) <= CHECK_EVERY).length} of ${all.length}</b><span>Reports sent, last ${CHECK_EVERY} days</span></div></div>
        ${all.length > 0 && all.every((c) => !c.total) && html`<${Notice} tone="warn">There is no skills list yet. <button class="link" onClick=${() => setTab('skills')}>Set it up</button><//>`}
        <div class="filters"><select aria-label="Room" value=${room} onChange=${(e) => setRoom(e.target.value)}><option value="">All rooms</option>${rooms.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></div>
        <${Panel} flush>${list.length ? html`<table class="cards"><thead><tr><th>Child</th><th>Skills for their age</th><th>Goals</th><th>Last seen to</th><th></th></tr></thead><tbody>${list.map((c) => html`<tr key=${c.id}><td class="who"><${Face} name=${c.name} /><a class="name" href=${`#/children/${c.id}/progress`}>${c.name}</a><small>${age(c.born, today)}</small></td>
          <td class="metercell">${c.total ? html`<${Meter} label="" can=${c.can} starting=${c.starting} total=${c.total} />` : html`<span class="muted">No skills listed for this age</span>`}</td><td data-l="Goals">${c.goals}${c.goals_late > 0 && html` <${Badge} tone="warn">${c.goals_late} past date<//>`}</td>
          <td data-l="Last seen to">${c.last_seen ? showDay(c.last_seen, short) : 'Never'} ${due(c) && html`<${Badge} tone="warn">Due<//>`}</td><td class="right"><a class="button" href=${`#/children/${c.id}/progress`}>Open</a></td></tr>`)}</tbody></table>` : html`<${Empty}>No children here.<//>`}<//><p class="muted">Children grow at their own pace. This page shows who has not been looked at lately. It does not rank them.</p>`;
    }}<//>`}<//>`;
}

function Skills() {
  const { centre, isManager, toast } = useApp(), [edit, setEdit] = useState(null);
  const data = useLoad(() => db.select('skills', { filters: [['centre_id', 'eq', centre.id]], order: 'from_months' }), [centre.id]);
  const start = async () => { try { await db.rpc('add_standard_skills', { p_centre: centre.id }); toast('Added. Change anything you like.'); } catch (e) { toast(e.message); } data.reload(); };
  const years = (n) => (n < 12 ? `${n} months` : `${+(n / 12).toFixed(1)} year${n === 12 ? '' : 's'}`);
  return html`<${Loaded} of=${data}>${(list) => { const bands = [...new Set(list.map((s) => `${s.from_months}-${s.to_months}`))]; return html`
    <${Notice}>This list helps teachers know what to look for. It is not a medical test. Have someone trained in early childhood check it before you rely on it.<//>
    ${!list.length ? html`<${Panel}><${Empty}>No skills yet.${isManager ? html` <button class="primary" onClick=${start}>Start with our list</button>` : ' A manager can add them.'}<//><//>` : html`${isManager && html`<p class="pad-b"><button class="primary" onClick=${() => setEdit({})}>Add skill</button></p>`}${bands.map((b) => { const [x, y] = b.split('-').map(Number), of = list.filter((s) => s.from_months === x && s.to_months === y); return html`<${Panel} key=${b} title=${`${x ? years(x) : 'Birth'} to ${years(y)}`} flush><table class="cards"><tbody>${byArea(of).flatMap(([, t, l]) => l.map((s) => html`<tr key=${s.id}><td>${s.name} ${!s.active && html`<${Badge}>Not used<//>`}</td><td class="muted">${t}</td><td class="right">${isManager && html`<button onClick=${() => setEdit(s)}>Edit</button>`}</td></tr>`))}</tbody></table><//>`; })}`}
    ${edit && html`<${FormModal} title=${edit.id ? 'Edit skill' : 'Add skill'} onClose=${() => { setEdit(null); data.reload(); }} onSubmit=${async (v) => { const row = { name: v.name, area: v.area, from_months: +v.a, to_months: +v.b }; if (row.to_months <= row.from_months) throw new Error('The second age must be higher.'); if (edit.id) await db.update('skills', edit.id, { ...row, active: v.on }); else await db.insert('skills', { centre_id: centre.id, ...row }); return 'Saved.'; }}><div class="form"><${Field} label="Skill" name="name" value=${edit.name} required wide /><${Field} label="Area" name="area" type="select" value=${edit.area} options=${Object.entries(AREAS)} wide />
      <${Field} label="From age (months)" name="a" type="number" min="0" max="143" value=${edit.from_months} required /><${Field} label="Up to age (months)" name="b" type="number" min="1" max="144" value=${edit.to_months} required />${edit.id && html`<${Field} type="check" name="on" label="In use" value=${edit.active} />`}</div><//>`}`; }}<//>`;
}

// ── A child's file ──
export function ChildProgress({ child, its }) {
  const { isManager } = useApp(), [modal, setModal] = useState(null), today = dayIn(its.timezone);
  const data = useLoad(() => db.rpc('child_progress', { p_child: child.id }), [child.id]), close = () => { setModal(null); data.reload(); };
  const first = child.known_as || child.first_name;
  return html`<${Loaded} of=${data}>${(p) => html`
    <${Panel} title="Skills for this age" actions=${p.skills.length > 0 && html`<button onClick=${() => setModal({ type: 'report' })}>Write report</button><button class="primary" onClick=${() => setModal({ type: 'check' })}>Do a check</button>`}>
      ${p.skills.length ? html`<${Areas} skills=${p.skills} /><${SkillList} skills=${p.skills} words=${{ not_yet: 'Not yet', none: 'Not checked' }} />` : html`<${Empty}>${child.date_of_birth ? html`No skills are listed for this age. <a href="#/progress/skills">Open the skills list</a>` : 'Add a date of birth first.'}<//>`}<//>
    <div class="cols"><${Panel} title="Goals" flush actions=${html`<button onClick=${() => setModal({ type: 'goal' })}>Add goal</button>`}><${Goals} goals=${p.goals} today=${today} act=${(g) => html`<button onClick=${() => setModal({ type: 'met', g })}>Close goal</button>`} /><//>
      <${Panel} title="New skills each month"><${Growth} months=${p.months} /><//></div>
    <${Panel} title="Reports sent to parents" flush><${Reports} list=${p.reports} onOpen=${(r) => setModal({ type: 'open', r })} /><//>
    ${modal?.type === 'check' && html`<${FormModal} title=${`Progress check: ${first}`} submit="Save check" onClose=${close} onSubmit=${async ({ note, ...v }) => { const marks = Object.fromEntries(p.skills.filter((s) => v[s.id] && v[s.id] !== s.status).map((s) => [s.id, v[s.id]])); if (!Object.keys(marks).length) throw new Error('Nothing has changed yet. Mark at least one skill.'); const n = await db.rpc('record_check', { p_child: child.id, p_marks: marks, p_note: note }); return `${n} skill${n === 1 ? '' : 's'} saved.`; }}>
      <p class="muted">Mark only what you have seen. Leave the rest. Parents see "Can do it" and "Starting to", never "Not yet".</p>${byArea(p.skills).map(([k, t, l]) => html`<div key=${k}><h3>${t}</h3>${l.map((s) => html`<fieldset class="mark" key=${s.id}><legend>${s.name}</legend><div class="choices">${MARKS.map(([m, w]) => html`<label><input type="radio" name=${s.id} value=${m} defaultChecked=${s.status === m} />${w}</label>`)}</div></fieldset>`)}</div>`)}
      <${Field} label="What you saw" name="note" type="area" rows="2" hint="Optional. Saved with every skill you change, and parents can read it." /><//>`}
    ${modal?.type === 'goal' && html`<${FormModal} title="Add goal" onClose=${close} onSubmit=${async (v) => { await db.rpc('set_goal', { p_child: child.id, p_area: v.area, p_title: v.title, p_target: v.day, p_home_tip: v.tip }); return 'Saved. The parent can see it.'; }}><${Field} label="Goal" name="title" required hint="Small and easy to see, for example: asks for help in words." /><${Field} label="Area" name="area" type="select" options=${Object.entries(AREAS)} /><${Field} label="How the family can help at home" name="tip" type="area" rows="2" /><${Field} label="Look again on" name="day" type="date" min=${addDays(today, 1)} value=${addDays(today, 42)} required /><//>`}
    ${modal?.type === 'met' && html`<${CloseGoal} g=${modal.g} onClose=${close} />`}
    ${modal?.type === 'report' && html`<${FormModal} title=${`Progress report: ${first}`} submit="Send to parents" onClose=${close} onSubmit=${async (v) => { await db.rpc('send_report', { p_child: child.id, p_title: v.title, p_strengths: v.good, p_next_steps: v.next, p_home_tip: v.tip }); return 'Sent. Parents get a reminder to read it.'; }}><${Notice}>If you are worried about something, speak to the parent first. A report should never be the first they hear of it.<//>
      <${Field} label="Title" name="title" value=${`Progress report, ${showDay(today, { month: 'long', year: 'numeric' })}`} required /><${Field} label="What is going well" name="good" type="area" rows="4" required /><${Field} label="What comes next" name="next" type="area" rows="3" required /><${Field} label="Ideas for home" name="tip" type="area" rows="2" /><p class="muted">The skills and goals above are added for you, as they are today.</p><//>`}
    ${modal?.type === 'open' && html`<${Report} r=${modal.r} name=${`${first} ${child.last_name}`} centre=${its} onClose=${() => setModal(null)} />`}
    <${ChildMilestones} child=${child} its=${its} />`}<//>`;
}

function CloseGoal({ g, onClose }) {
  const [met, setMet] = useState('yes');
  return html`<${FormModal} title=${g.title} onClose=${onClose} onSubmit=${async (v) => { await db.rpc('close_goal', { p_id: g.id, p_met: met === 'yes', p_seen: v.seen }); return met === 'yes' ? 'Well done. It is now a milestone.' : 'Closed.'; }}><div class="choices">${[['yes', 'Reached'], ['no', 'Stop working on it']].map(([k, t]) => html`<label key=${k}><input type="radio" name="met" value=${k} checked=${met === k} onChange=${() => setMet(k)} />${t}</label>`)}</div>${met === 'yes' && html`<${Field} label="What you saw" name="seen" type="area" required hint="Parents can read this." />`}<//>`;
}

const SkillList = ({ skills, words }) => html`<details><summary>See every skill</summary>${byArea(skills).map(([k, t, l]) => html`<div key=${k}><h3>${t}</h3><ul class="todo tight">${l.map((s) => html`<li key=${s.id}><span>${s.name}</span>${s.status === 'achieved' ? html`<${Badge} tone="good">Can do it<//>` : s.status === 'emerging' ? html`<${Badge} tone="warn">Starting to<//>` : html`<span class="muted">${s.status ? words.not_yet : words.none}</span>`}</li>`)}</ul></div>`)}</details>`;
const Goals = ({ goals, today, act }) => goals.length ? html`<ul class="todo">${goals.map((g) => html`<li key=${g.id}><span><b>${g.title}</b><br /><small>${AREAS[g.area]}. ${g.status === 'met' ? `Reached ${showDay(g.closed_on, short)}` : `Look again ${showDay(g.target_on, short)}`}</small>${g.home_tip && html`<br /><span class="pre"><b>At home:</b> ${g.home_tip}</span>`}</span>${g.status === 'met' ? html`<${Badge} tone="good">Reached<//>` : act ? act(g) : g.target_on < today ? null : html`<${Badge} tone="info">Working on it<//>`}</li>`)}</ul>` : html`<${Empty}>No goals yet.<//>`;
const Growth = ({ months }) => { const n = months.reduce((t, m) => t + m.n, 0); return html`<${Columns} rows=${months} series=${[{ key: 'n', tone: 'in' }]} text=${(v) => `${v} new skill${v === 1 ? '' : 's'}`} headline=${html`<b>${n}</b> in six months`} label=${`New skills by month: ${months.map((m) => `${showDay(m.month, { month: 'long' })} ${m.n}`).join(', ')}`} />`; };
const Reports = ({ list, onOpen }) => list.length ? html`<ul class="todo">${list.map((r) => html`<li key=${r.id}><span><b>${r.title}</b><br /><small>${r.by}, ${showDay(r.sent_at.slice(0, 10))}</small></span><button onClick=${() => onOpen(r)}>Open</button></li>`)}</ul>` : html`<${Empty}>No reports yet.<//>`;

function Report({ r, name, centre, onClose }) {
  const goals = r.snapshot.goals;
  return html`<${Paper} title=${r.title} centre=${centre} onClose=${onClose}><div><h1>${name}</h1><p class="muted">${r.title}. Written by ${r.by}, ${showDay(dayIn(centre.timezone, r.sent_at))}.</p></div>
    <div><h2>What is going well</h2><p class="pre">${r.strengths}</p></div>${r.snapshot.skills.length > 0 && html`<div><h2>Skills for this age</h2><${Areas} skills=${r.snapshot.skills} /></div>`}
    <div><h2>What comes next</h2><p class="pre">${r.next_steps}</p></div>${goals.length > 0 && html`<div><h2>Goals</h2><ul>${goals.map((g) => html`<li key=${g.id}>${g.title}${g.status === 'met' ? ' (reached)' : ''}</li>`)}</ul></div>`}${r.home_tip && html`<div><h2>Ideas for home</h2><p class="pre">${r.home_tip}</p></div>`}<//>`;
}

// ── The parent's side ──
export function FamilyProgress({ kid, tz }) {
  const [open, setOpen] = useState(null), data = useLoad(() => db.rpc('parent_progress', { p_child: kid.id }), []);
  return html`<${Loaded} of=${data}>${(p) => html`
    ${p.reports.length > 0 && html`<${Panel} title="Reports" flush><${Reports} list=${p.reports} onOpen=${setOpen} /><//>`}
    <${Panel} title="Skills for this age">${p.skills.length ? html`<${Areas} skills=${p.skills} /><${SkillList} skills=${p.skills} words=${{ none: 'Still to come' }} /><p class="muted after">Children grow at their own pace. If something worries you, talk to the teacher or your clinic.</p>` : html`<${Empty}>The centre has not listed skills for this age yet.<//>`}<//>
    <${Panel} title="What we are working on" flush><${Goals} goals=${p.goals} today=${dayIn(tz)} /><//>
    <${Panel} title="New skills each month"><${Growth} months=${p.months} /><//>
    ${open && html`<${Report} r=${open} name=${kid.name} centre=${kid.centre} onClose=${() => setOpen(null)} />`}`}<//>`;
}
