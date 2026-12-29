import { render, useState, useEffect, useCallback, useMemo } from '../vendor/preact-htm.js';
import { html, App, Notice, dayIn, showDay } from './ui.js';
import { db, mode } from './db.js';
import { Login, NewPassword, NoAccess, Unconfigured } from './screens/login.js';
import { Today } from './screens/today.js';
import { Register } from './screens/register.js';
import { Log } from './screens/log.js';
import { Children, Child } from './screens/children.js';
import { Medicine } from './screens/medicine.js';
import { Incidents } from './screens/incidents.js';
import { Settings, ROLES } from './screens/settings.js';

const NAV = [['today', 'Today'], ['register', 'Register'], ['log', 'Daily log'], ['medicine', 'Medicine'], ['children', 'Children'], ['incidents', 'Incidents'], ['settings', 'Settings', true]];
const SCREENS = { today: Today, register: Register, log: Log, medicine: Medicine, children: Children, incidents: Incidents, settings: Settings };
const CENTRE = 'pikadon.centre';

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
  const [page = '', id] = useRoute();

  const refresh = useCallback(async () => {
    try {
      const [me] = await db.rpc('claim_membership');
      if (!me) { setBase({ me: null }); return; }
      const [centres, allRooms, members] = await Promise.all([db.select('centres', { order: 'name' }), db.select('rooms', { order: 'min_age_months' }), db.select('members', { order: 'full_name' })]);
      setBase({ me, centres, allRooms, members }); setError('');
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
  if (!base.me || !centre) return html`<${NoAccess} onRetry=${refresh} />`;
  const now = SCREENS[page] ? page : 'today', Screen = SCREENS[now];
  const signOut = () => { location.hash = ''; db.auth.signOut(); };
  return html`<${App.Provider} value=${ctx}>
    <div class="shell"><aside class="side"><div class="brand"><img src="icon.svg" alt="" />Pikadon</div>
        <nav class="nav" aria-label="Main">${NAV.filter(([, , managers]) => !managers || ctx.isManager).map(([k, t]) => html`<a key=${k} class=${k} href=${'#/' + k} aria-current=${now === k ? 'page' : undefined}>${t}</a>`)}</nav>
        <div class="whoami"><b>${base.me.full_name}</b><p class="muted">${ROLES[base.me.role]}</p><button class="link" onClick=${signOut}>Sign out</button></div></aside>
      <div>${mode === 'demo' && html`<div class="demo">Demo with sample data. Nothing here is a real child.</div>`}<div class="top">${base.centres.length > 1 ? html`<select aria-label="Centre" value=${centre.id} onChange=${(e) => { localStorage.setItem(CENTRE, e.target.value); setCentreId(e.target.value); if (id) location.hash = '#/' + now; }}>${base.centres.map((c) => html`<option value=${c.id}>${c.name}</option>`)}</select>` : html`<b>${centre.name}</b>`}
          <span class="muted today">${showDay(dayIn(centre.timezone), { weekday: 'long', day: 'numeric', month: 'long' })}</span><span class="me actions">${ctx.isManager && html`<a href="#/settings">Settings</a>`}<button class="link" onClick=${signOut}>Sign out</button></span></div>
        <main key=${centre.id + now + (id || '')}>${error && html`<${Notice} tone="warn">${error}<//>`}${now === 'children' && id ? html`<${Child} id=${id} />` : html`<${Screen} />`}</main></div></div>
    ${message && html`<div class="toast" role="status">${message}</div>`}<//>`;
}

render(html`<${Root} />`, document.getElementById('app'));
