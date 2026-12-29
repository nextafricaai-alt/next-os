import { html, useState, useEffect, useRef, useCallback, createContext, useContext } from '../vendor/preact-htm.js';
import { Dots, Face } from './brand.js';
export { html };

export const App = createContext(null);
export const useApp = () => useContext(App);

// ── Dates, always in the centre's own time zone ──
export const dayIn = (tz, at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
export const timeIn = (tz, at) => at ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at)) : '';
export const showDay = (day, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => day ? new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(new Date(day + 'T00:00:00Z')) : '';
export const showAt = (tz, at) => at ? `${showDay(dayIn(tz, at), { day: 'numeric', month: 'short' })}, ${timeIn(tz, at)}` : '';
export const weekday = (day) => new Date(day + 'T00:00:00Z').getUTCDay() || 7;
export const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export function toIso(tz, day, time) {
  if (!day || !time) return null;
  const wanted = Date.parse(`${day}T${time}:00Z`);
  let guess = wanted;
  for (let i = 0; i < 2; i++) guess += wanted - Date.parse(`${dayIn(tz, guess)}T${timeIn(tz, guess)}:00Z`);
  return new Date(guess).toISOString();
}
export function ageMonths(dob, day) {
  const [y, m, d] = dob.split('-').map(Number), [Y, M, D] = day.split('-').map(Number);
  return (Y - y) * 12 + M - m - (D < d ? 1 : 0);
}
export function age(dob, day) {
  if (!dob) return 'Age not set';
  const n = ageMonths(dob, day);
  return n < 0 ? 'Not born yet' : n < 24 ? `${n} mo` : `${Math.floor(n / 12)} yr ${n % 12} mo`;
}
export const nameOf = (c) => c ? `${c.known_as || c.first_name} ${c.last_name}` : '';
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ── Loading: fetch, refresh every 30 seconds and whenever the person comes back ──
export function useLoad(fn, deps) {
  const [state, set] = useState({ data: null, error: null });
  const run = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++run.current;
    try { const data = await fn(); if (mine === run.current) set({ data, error: null }); }
    catch (error) { if (mine === run.current) set((s) => ({ data: s.data, error })); }
  }, deps);
  useEffect(() => {
    set({ data: null, error: null });
    reload();
    const onShow = () => { if (!document.hidden) reload(); };
    const timer = setInterval(onShow, 30000);
    document.addEventListener('visibilitychange', onShow);
    return () => { run.current++; clearInterval(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [reload]);
  return { ...state, reload };
}

// The wrapper keeps the page in order: this Preact misplaces neighbours when one loading line turns into several panels.
export const Loaded = ({ of, children }) => html`<div class="loaded">${!of.data ? of.error ? html`<${Notice} tone="bad">${of.error.message} <button class="link" onClick=${of.reload}>Try again</button><//>` : html`<p class="muted pad">Loading…</p>`
  : html`${of.error && html`<${Notice} tone="warn">This page may be out of date. ${of.error.message} <button class="link" onClick=${of.reload}>Try again</button><//>`}${children(of.data)}`}</div>`;

// ── Pieces ──
export const Notice = ({ tone = 'info', children }) => html`<div class=${'notice ' + tone} role=${tone === 'bad' ? 'alert' : 'status'}>${children}</div>`;
export const Badge = ({ tone = '', children }) => html`<span class=${'badge ' + tone}>${children}</span>`;
export const Empty = ({ children }) => html`<p class="empty">${children}</p>`;
export const Phone = ({ n }) => n ? html`<a href=${'tel:' + String(n).replace(/[^\d+]/g, '')}>${n}</a>` : null;

// hero: the dark header used where a page opens a section of the day.
export const Page = ({ title, sub, actions, children, hero, face, extra }) => html`
  <header class=${'page-head' + (hero ? ' hero' : '')}>${hero && html`<${Dots} />`}${face && html`<${Face} name=${face} big />`}<div class="grow"><h1>${title}</h1>${sub && html`<p class="muted">${sub}</p>`}</div>
    ${actions && html`<div class="actions">${actions}</div>`}${extra}</header>${children}`;

export const Panel = ({ title, actions, children, flush }) => html`
  <section class=${'panel' + (flush ? ' flush' : '')}>
    ${title && html`<div class="panel-head"><h2>${title}</h2>${actions && html`<div class="actions">${actions}</div>`}</div>`}${children}</section>`;

export const Tabs = ({ items, value, onChange, label }) => html`
  <div class="tabs" role="group" aria-label=${label}>${items.map(([key, text, count]) => html`
    <button key=${key} aria-pressed=${value === key} onClick=${() => onChange(key)}>${text}${count !== undefined && html` <span class="count">${count}</span>`}</button>`)}</div>`;

export function Allergies({ list, short }) {
  if (!list?.length) return null;
  const severe = list.some((a) => a.severity === 'severe');
  return html`<${Badge} tone=${severe ? 'bad' : 'warn'}>${short ? '' : 'Allergy: '}${list.map((a) => a.allergen).join(', ')}${severe ? ' (severe)' : ''}<//>`;
}

let nextId = 0;
export function Field({ label, name, type = 'text', value, options, required, hint, wide, rows = 3, ...rest }) {
  const id = useRef(`f${++nextId}`).current;
  const common = { id, name, required, 'aria-describedby': hint ? id + 'h' : undefined, ...rest };
  if (type === 'check') {
    return html`<label class=${'check' + (wide ? ' wide' : '')}><input type="checkbox" ...${common} defaultChecked=${!!value} /><span>${label}${hint && html`<small id=${id + 'h'}>${hint}</small>`}</span></label>`;
  }
  return html`<div class=${'field' + (wide ? ' wide' : '')}>
    <label for=${id}>${label}${required ? html`<span class="req" aria-hidden="true"> *</span>` : ''}</label>
    ${type === 'select' ? html`<select ...${common}>${options.map(([v, t]) => html`<option value=${v} selected=${String(v) === String(value ?? '')}>${t}</option>`)}</select>`
      : type === 'area' ? html`<textarea ...${common} rows=${rows} defaultValue=${value ?? ''}></textarea>`
      : html`<input type=${type} ...${common} defaultValue=${value ?? ''} />`}
    ${hint && html`<small id=${id + 'h'}>${hint}</small>`}</div>`;
}

export function Modal({ title, onClose, children }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog ref=${ref} aria-label=${title} onCancel=${(e) => { e.preventDefault(); onClose(); }}>
    <div class="modal-head"><h2>${title}</h2><button type="button" class="close" aria-label="Close" onClick=${onClose}>×</button></div>${children}</dialog>`;
}

// A form in a dialog. Stays open with the message if saving fails, so nothing typed is lost.
export function FormModal({ title, submit = 'Save', danger, onSubmit, onClose, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useApp();
  const send = async (e) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget, values = {};
    for (const el of form.elements) {
      if (!el.name || (el.type === 'radio' && !el.checked)) continue;
      values[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
    }
    setBusy(true); setError('');
    try {
      const said = await onSubmit(values);
      if (typeof said === 'string') toast(said);
      onClose();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return html`<${Modal} title=${title} onClose=${onClose}><form onSubmit=${send}>
    <div class="modal-body">${children}${error && html`<${Notice} tone="bad">${error}<//>`}</div>
    <div class="modal-foot"><button type="button" onClick=${onClose}>Cancel</button>
      <button class=${danger ? 'danger' : 'primary'} disabled=${busy}>${busy ? 'Saving…' : submit}</button></div></form><//>`;
}
export const orNull = (v) => (v === '' || v === undefined ? null : v);
