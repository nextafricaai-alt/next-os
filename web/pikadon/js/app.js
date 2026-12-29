import { render, useState, useEffect, useCallback, useMemo } from '../vendor/preact-htm.js';
import { html, App, useApp, Page, Notice, dayIn, showDay } from './ui.js';
import { db, mode } from './db.js';
import { Logo, Icon, Face } from './brand.js';
import { Login, NewPassword, NoAccess, Unconfigured } from './screens/login.js';
import { Today } from './screens/today.js';
import { Register } from './screens/register.js';
import { Log } from './screens/log.js';
import { Children, Child } from './screens/children.js';
import { Medicine } from './screens/medicine.js';
import { Incidents } from './screens/incidents.js';
import { Settings, ROLES } from './screens/settings.js';
import { Money } from './screens/money.js';
import { Staffing } from './screens/staff.js';
import { Operations } from './screens/operations.js';
import { Overview } from './screens/owner.js';
import { Services, Headcount, HeadcountBar, Board } from './screens/premium.js';
import { Parents } from './screens/parents.js';
import { Family } from './screens/family.js';
import { Progress } from './screens/progress.js';
import { Reminders } from './screens/reminders.js';

// key, label, managers only. The first four also sit in the phone's bottom bar; the rest are under More.
const NAV = [['today', 'Today'], ['register', 'Register'], ['log', 'Daily log'], ['children', 'Children'], ['progress', 'Progress'], ['reminders', 'Reminders'], ['medicine', 'Medicine'], ['services', 'Services'], ['parents', 'Parents'], ['incidents', 'Incidents'], ['staff', 'Staff'], ['operations', 'Operations'], ['headcount', 'Headcount'], ['board', 'Live board'], ['money', 'Money', true], ['overview', 'Overview', true], ['settings', 'Settings', true]];
const More = () => { const { isManager } = useApp(); return html`<${Page} title="Menu"><nav class="morelist" aria-label="More">${NAV.slice(4).filter(([, , m]) => !m || isManager).map(([k, t]) => html`<a key=${k} href=${'#/' + k}><${Icon} name=${k} />${t}</a>`)}</nav><p class="pad"><${ThemeButton} /></p><//>`; };
const SCREENS = { today: Today, register: Register, log: Log, medicine: Medicine, children: Children, progress: Progress, reminders: Reminders, incidents: Incidents, money: Money, parents: Parents, staff: Staffing, operations: Operations, services: Services, headcount: Headcount, overview: Overview, settings: Settings, more: More };
const CENTRE = 'pikadon.centre';

// Dark unless this device chose light.
export const theme = { get: () => localStorage.getItem('pikadon.theme') || 'dark', set: (t) => { localStorage.setItem('pikadon.theme', t); document.documentElement.dataset.theme = t; } };
document.documentElement.dataset.theme = theme.get();
function ThemeButton() { const [t, set] = useState(theme.get); const next = t === 'dark' ? 'light' : 'dark'; return html`<button class="link" onClick=${() => { theme.set(next); set(next); }}>${next === 'light' ? 'Light colours' : 'Dark colours'}</button>`; }

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/');
  const [route, set] = useState(read);
  useEffect(() => {
    const on = () => { set(read()); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

function Root() {
  const [user, setUser] = useState(undefined);
  const [recovering, setRecovering] = useState(false);
  useEffect(() => {
    if (!db) return;
    db.auth.onChange((event, u) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      setUser((old) => old && u && old.id === u.id ? old : u);
    });
  }, []);
  if (!db) return html`<${Unconfigured} />`;
  if (user === undefined) return html`<p class="boot">Opening Pikadon…</p>`;
  if (recovering && user) return html`<${NewPassword} onDone=${() => setRecovering(false)} />`;
  return user ? html`<${Shell} key=${user.id} />` : html`<${Login} />`;
}

function Shell() {
  const [base, setBase] = useState(null);
  const [error, setError] = useState('');
  const [centreId, setCentreId] = useState(() => localStorage.getItem(CENTRE));
  const [message, setMessage] = useState('');
  const [asParent, setAsParent] = useState(false);
  const [page = '', id, part] = useRoute();

  const refresh = useCallback(async () => {
    try {
      const [me] = await db.rpc('claim_membership');
      const family = await db.rpc('parent_home');
      if (!me) { setBase({ me: null, family }); setError(''); return; }
      const [centres, allRooms, members] = await Promise.all([db.select('centres', { order: 'name' }), db.select('rooms', { order: 'min_age_months' }), db.select('members', { order: 'full_name' })]);
      setBase({ me, family, centres, allRooms, members }); setError('');
    } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { refresh(); const t = setInterval(() => !document.hidden && refresh(), 300000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!message) return; const t = setTimeout(() => setMessage(''), 5000); return () => clearTimeout(t); }, [message]);

  const centre = base?.centres && (base.centres.find((c) => c.id === centreId) || base.centres.find((c) => c.active) || base.centres[0]);
  const ctx = useMemo(() => centre && ({
    ...base, centre, refresh, toast: setMessage, isManager: base.me.role !== 'staff',
    rooms: base.allRooms.filter((r) => r.centre_id === centre.id && r.active),
    memberName: (m) => base.members.find((x) => x.id === m)?.full_name || 'Someone else',
  }), [base, centre]);

  if (!base) return error ? html`<${NoAccess} error=${error} onRetry=${refresh} />` : html`<p class="boot">Opening Pikadon…</p>`;
  const signOut = () => { location.hash = ''; db.auth.signOut(); };
  if (base.family?.children.length && (asParent || !base.me)) return html`<${Family} theme=${html`<${ThemeButton} />`} first=${base.family} onSignOut=${signOut} onBack=${base.me && (() => setAsParent(false))} />`;
  if (!base.me || !centre) return html`<${NoAccess} onRetry=${refresh} />`;
  if (page === 'board') return html`<${App.Provider} value=${ctx}><${HeadcountBar} /><${Board} /><//>`;
  const now = SCREENS[page] ? page : 'today', Screen = SCREENS[now];
  return html`<${App.Provider} value=${ctx}>
    <div class="shell"><aside class="side"><${Logo} />
        <nav class="nav" aria-label="Main">${[...NAV.slice(0, 2), ['more', 'Menu'], ...NAV.slice(2).filter(([, , managers]) => !managers || ctx.isManager)].map(([k, t], i) => html`<a key=${k} class=${k === 'more' ? 'onphone' : i > 4 ? 'offphone' : ''} href=${'#/' + k} aria-current=${now === k || (k === 'more' && NAV.findIndex(([n]) => n === now) > 3) ? 'page' : undefined}><${Icon} name=${k} /><span>${t}</span></a>`)}</nav>
        <div class="whoami"><div class="id"><${Face} name=${base.me.full_name} /><div><b>${base.me.full_name}</b><p>${ROLES[base.me.role]}</p></div></div>${base.family?.children.length > 0 && html`<p><button class="link" onClick=${() => setAsParent(true)}>My children</button></p>`}<p><${ThemeButton} /></p><button class="link" onClick=${signOut}>Sign out</button></div></aside>
      <div>${mode === 'demo' && html`<div class="demo">Demo with sample data. Nothing here is a real child.</div>`}${now !== 'headcount' && html`<${HeadcountBar} />`}<div class="top">${base.centres.length > 1 ? html`<select aria-label="Centre" value=${centre.id} onChange=${(e) => { localStorage.setItem(CENTRE, e.target.value); setCentreId(e.target.value); if (id) location.hash = '#/' + now; }}>${base.centres.map((c) => html`<option value=${c.id}>${c.name}</option>`)}</select>` : html`<b>${centre.name}</b>`}
          <span class="muted today">${showDay(dayIn(centre.timezone), { weekday: 'long', day: 'numeric', month: 'long' })}</span><span class="me actions"><button class="link" onClick=${signOut}>Sign out</button></span></div>
        <main key=${centre.id + now + (id || '')} class=${now === 'more' ? 'menu' : ''}>${error && html`<${Notice} tone="warn">${error}<//>`}${now === 'children' && id ? html`<${Child} id=${id} part=${part} />` : html`<${Screen} part=${id} />`}</main></div></div>
    ${message && html`<div class="toast" role="status">${message}</div>`}<//>`;
}

render(html`<${Root} />`, document.getElementById('app'));
