import { useState, useEffect } from '../../vendor/preact-htm.js';
import { html, Field, Notice } from '../ui.js';
import { db, mode } from '../db.js';
import { Logo, Dots, Face } from '../brand.js';
import { SITE_URL } from '../../config.js';

const Frame = ({ children }) => html`<div class="login"><div class="welcome"><${Dots} /><${Logo} /><p class="say">Every child known by name, <em>every day.</em></p><p class="sub">For Pikadon families and staff.${SITE_URL && html` <a href=${SITE_URL}>Visit our website</a>`}</p></div><div class="sheet">${children}</div></div>`;

export function Login() {
  if (mode === 'demo') return html`<${DemoLogin} />`;
  const [view, setView] = useState('in');
  const text = { in: ['Sign in', 'Sign in'], up: ['Set up your login', 'Create login'], forgot: ['Reset your password', 'Send reset link'] }[view];
  return html`<${AuthForm} key=${view} title=${text[0]} submit=${text[1]} onSubmit=${async (v) => {
      if (view === 'in') { await db.auth.signIn(v.email, v.password); return null; }
      if (view === 'forgot') { await db.auth.forgot(v.email); return 'If that email has a login, a reset link is on its way.'; }
      samePassword(v);
      await db.auth.signUp(v.email, v.password);
      return 'Check your email and open the link to finish. If you already have a login, sign in or reset your password.';
    }} foot=${html`${view !== 'in' && html`<button class="link" onClick=${() => setView('in')}>Back to sign in</button>`}${view === 'in' && html`<button class="link" onClick=${() => setView('up')}>First time here? Set up your login</button><button class="link" onClick=${() => setView('forgot')}>Forgot your password?</button>`}`}>
    ${view === 'up' && html`<p class="muted">Use the email the centre has for you. Parents: ask the centre to switch on your access first.</p>`}
    <${Field} label="Email" name="email" type="email" autocomplete="username" required />
    ${view !== 'forgot' && html`<${Field} label="Password" name="password" type="password" minlength=${view === 'up' ? 10 : undefined} autocomplete=${view === 'up' ? 'new-password' : 'current-password'} required hint=${view === 'up' ? 'At least 10 characters.' : undefined} />`}
    ${view === 'up' && html`<${Field} label="Repeat password" name="again" type="password" autocomplete="new-password" required />`}<//>`;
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

function DemoLogin() {
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => { db.auth.demoUsers().then(setUsers, (e) => setError(e.message)); }, []);
  return html`<${Frame}><h1>Demo sign-in</h1><p class="muted">${globalThis.PIKADON_PREVIEW ? 'A preview with invented people. Choose who to be. What you change is not saved: refreshing the page starts again.' : 'Sample data on this computer only. Choose who to be.'}</p>${error && html`<${Notice} tone="bad">${error}<//>`}
    ${!users.length && !error && html`<p role="status">Getting the sample centre ready. This can take a minute the first time.</p>`}<div class="userlist">${users.map((u) => html`<button key=${u.id} onClick=${() => db.auth.demoSignIn(u.id)}><${Face} name=${u.full_name} /><span>${u.full_name}<small>${u.role}${u.centre ? ', ' + u.centre : ', all centres'}</small></span></button>`)}</div><//>`;
}

export const Unconfigured = () => html`<${Frame}><h1>Not set up yet</h1><p>Pikadon has not been connected to its database.</p><//>`;
export const NoAccess = ({ error, onRetry }) => html`<${Frame}><h1>${error ? 'Could not open Pikadon' : 'No access'}</h1><p>${error || 'Your login is not linked to a centre or a child. Ask the centre to check that they have this exact email and that your access is on.'}</p>
  <button onClick=${onRetry}>Try again</button><button onClick=${() => db.auth.signOut()}>Sign out</button><//>`;
