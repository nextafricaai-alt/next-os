import { useState } from '../../vendor/preact-htm.js';
import { html, Field, Notice } from '../ui.js';
import { db, mode } from '../db.js';
import { Logo, Dots } from '../brand.js';
import { SITE_URL, SIGN_IN_WITH } from '../../config.js';

const Frame = ({ children }) => html`<div class="login"><div class="welcome"><${Dots} /><${Logo} /><p class="say">Every child known by name, <em>every day.</em></p><p class="sub">For Pikadon families and staff.${SITE_URL && html` <a href=${SITE_URL}>Visit our website</a>`}</p></div><div class="sheet">${children}</div></div>`;

// Standard sign-in: a known account first, or email and password.
const PROVIDERS = {
  google: ['Google', html`<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`],
  apple: ['Apple', html`<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701z"/></svg>`],
  azure: ['Microsoft', html`<svg viewBox="0 0 23 23" aria-hidden="true"><path fill="#f25022" d="M1 1h10v10H1z"/><path fill="#7fba00" d="M12 1h10v10H12z"/><path fill="#00a4ef" d="M1 12h10v10H1z"/><path fill="#ffb900" d="M12 12h10v10H12z"/></svg>`],
};
const VIEWS = {
  in: { title: 'Welcome back', sub: 'Sign in to Pikadon', submit: 'Sign in' },
  up: { title: 'Create your account', sub: 'Use the email your centre has for you.', submit: 'Create account' },
  forgot: { title: 'Reset your password', sub: 'We will email you a link to choose a new one.', submit: 'Send reset link' },
};
// Who each choice opens in the demo and the public preview, where there are no real accounts.
const DEMO_AS = { Manager: 'Mary Manager', Owner: 'Olive Owner', Teacher: 'Tom Teacher', Parent: 'Joy Sample' };

export function Login() {
  const demo = mode === 'demo';
  const [view, setView] = useState('in'), [state, set] = useState({}), [role, setRole] = useState('Manager');
  const v = VIEWS[view], go = (next) => { set({}); setView(next); };
  const run = async (key, work) => { set({ busy: key }); try { set({ done: await work() }); } catch (e) { set({ error: e.message }); } };
  const enter = async () => {
    const who = (await db.auth.demoUsers()).find((u) => u.full_name === DEMO_AS[role]);
    if (!who) throw new Error('That sample person is missing. Refresh the page and try again.');
    db.auth.demoSignIn(who.id);
  };
  const submit = (e) => {
    e.preventDefault();
    if (state.busy) return;
    const f = Object.fromEntries(new FormData(e.currentTarget)), email = f.email?.trim();
    run('form', async () => {
      if (demo) return view === 'forgot' ? 'In the real app, a reset link goes to your email. Here, go back and press Sign in.' : enter();
      if (view === 'in') { await db.auth.signIn(email, f.password); return null; }
      if (view === 'forgot') { await db.auth.forgot(email); return 'If that email has a login, a reset link is on its way.'; }
      await db.auth.signUp(email, f.password);
      return 'Check your email and open the link to finish. If you already have a login, sign in or reset your password.';
    });
  };
  const offered = Object.keys(PROVIDERS).filter((p) => demo || SIGN_IN_WITH.includes(p));
  return html`<${Frame}><div class="auth"><header><h1>${v.title}</h1><p class="muted">${v.sub}</p></header>
    ${demo && view !== 'forgot' && html`<div class="as"><span id="as">Preview as</span><div class="seg" role="group" aria-labelledby="as">${Object.keys(DEMO_AS).map((r) => html`<button type="button" key=${r} aria-pressed=${role === r} onClick=${() => setRole(r)}>${r}</button>`)}</div></div>`}
    ${view !== 'forgot' && offered.length > 0 && html`<div class="providers">${offered.map((p) => html`<button type="button" key=${p} disabled=${!!state.busy} onClick=${() => run(p, () => demo ? enter() : db.auth.provider(p))}>${PROVIDERS[p][1]}<span>${state.busy === p ? 'Opening…' : 'Continue with ' + PROVIDERS[p][0]}</span></button>`)}</div><div class="or"><span>or</span></div>`}
    <form key=${view} onSubmit=${submit} noValidate=${demo}>
      <${Field} label="Email" name="email" type="email" placeholder="you@example.com" autocomplete=${demo ? 'off' : 'username'} required=${!demo} />
      ${view !== 'forgot' && html`<${Password} fresh=${view === 'up'} demo=${demo} onForgot=${view === 'in' && (() => go('forgot'))} />`}
      ${state.error && html`<${Notice} tone="bad">${state.error}<//>`}${state.done && html`<${Notice} tone="good">${state.done}<//>`}
      <button class="primary" disabled=${!!state.busy}>${state.busy === 'form' ? (demo ? 'Opening Pikadon…' : 'Please wait…') : v.submit}</button></form>
    <p class="switch">${view === 'in' ? html`New to Pikadon? <button class="link" onClick=${() => go('up')}>Create an account</button>` : view === 'up' ? html`Already have an account? <button class="link" onClick=${() => go('in')}>Sign in</button>` : html`<button class="link" onClick=${() => go('in')}>Back to sign in</button>`}</p>
    ${view === 'up' && !demo && html`<p class="fine">Parents: ask the centre to switch on your access first.</p>`}
    ${demo && html`<p class="fine">This is a preview with invented people. No password is needed: just press ${v.submit}. Please don't type a real one. Changes are not saved.</p>`}</div><//>`;
}

function Password({ fresh, demo, onForgot }) {
  const [show, setShow] = useState(false);
  return html`<div class="field"><div class="label-row"><label for="pw">Password</label>${onForgot && html`<button type="button" class="link" onClick=${onForgot}>Forgot password?</button>`}</div>
    <div class="pw"><input id="pw" name="password" type=${show ? 'text' : 'password'} placeholder=${demo ? 'Not needed in the preview' : ''} autocomplete=${demo ? 'off' : fresh ? 'new-password' : 'current-password'} required=${!demo} minlength=${fresh && !demo ? 10 : undefined} aria-describedby=${fresh ? 'pwh' : undefined} />
      <button type="button" class="link" aria-label=${show ? 'Hide password' : 'Show password'} onClick=${() => setShow(!show)}>${show ? 'Hide' : 'Show'}</button></div>${fresh && html`<small id="pwh">At least 10 characters.</small>`}</div>`;
}
const samePassword = (v) => { if (v.password !== v.again) throw new Error('The two passwords are different.'); };

export const NewPassword = ({ onDone }) => html`<${AuthForm} title="Choose a new password" submit="Save password" onSubmit=${async (v) => { samePassword(v); await db.auth.setPassword(v.password); onDone(); }}>
  <${Field} label="New password" name="password" type="password" minlength="10" autocomplete="new-password" required hint="At least 10 characters." /><${Field} label="Repeat password" name="again" type="password" autocomplete="new-password" required /><//>`;

function AuthForm({ title, submit, onSubmit, children, foot }) {
  const [state, set] = useState({});
  return html`<${Frame}><h1>${title}</h1><form onSubmit=${async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.currentTarget));
      v.email = v.email?.trim();
      set({ busy: true });
      try { set({ done: await onSubmit(v) }); } catch (err) { set({ error: err.message }); }
    }}>${children}${state.error && html`<${Notice} tone="bad">${state.error}<//>`}${state.done && html`<${Notice} tone="good">${state.done}<//>`}
    <button class="primary" disabled=${state.busy}>${state.busy ? 'Please wait…' : submit}</button></form>${foot}<//>`;
}

export const Unconfigured = () => html`<${Frame}><h1>Not set up yet</h1><p>Pikadon has not been connected to its database.</p><//>`;
export const NoAccess = ({ error, onRetry }) => html`<${Frame}><h1>${error ? 'Could not open Pikadon' : 'No access'}</h1><p>${error || 'Your login is not linked to a centre or a child. Ask the centre to check that they have this exact email and that your access is on.'}</p>
  <button onClick=${onRetry}>Try again</button><button onClick=${() => db.auth.signOut()}>Sign out</button><//>`;
