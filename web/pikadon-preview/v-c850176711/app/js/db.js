// All data access. Uses Supabase, or the local demo server when running on this computer
// with no project configured. Screens never know which one is in use.
import { SUPABASE_URL, SUPABASE_ANON_KEY, NIA_URL } from '../config.js';

const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
// Set by the public preview page, which runs sample data inside the visitor's browser.
const PREVIEW = globalThis.PIKADON_PREVIEW;
export const mode = PREVIEW ? 'demo' : SUPABASE_URL ? 'live' : LOCAL ? 'demo' : 'unconfigured';
const PAGE = 1000;

function clean(error) {
  const text = String(error?.message || error || '');
  if (/failed to fetch|networkerror|load failed/i.test(text)) return new Error('No connection. Nothing was saved. Check the internet and try again.');
  if (/members_email_key/.test(text)) return new Error('Someone with that email already exists.');
  if (/duplicate key/.test(text)) return new Error('That already exists.');
  if (/row-level security|permission denied/.test(text)) return new Error('You do not have permission to do that.');
  if (/child_allergies_check/.test(text)) return new Error('A severe allergy needs an emergency action.');
  if (/violates check constraint/.test(text)) return new Error('One of the values is not valid. Check the form.');
  return new Error(text || 'Something went wrong.');
}

function liveDb() {
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const run = async (query) => {
    const { data, error } = await query;
    if (error) throw clean(error);
    return data;
  };
  const changed = async (query) => {
    const rows = await run(query);
    if (!rows.length) throw new Error('Nothing was changed. You may not have permission.');
    return rows[0];
  };
  return {
    async select(table, { filters = [], order = 'id', desc = false, limit } = {}) {
      // Supabase caps each response, so read every page: a short list could hide an allergy.
      const rows = [];
      for (;;) {
        let q = sb.from(table).select('*');
        for (const [col, op, val] of filters) q = op === 'is_null' ? q.is(col, null) : op === 'in' ? q.in(col, val) : q[op](col, val);
        q = q.order(order, { ascending: !desc });
        if (order !== 'id') q = q.order('id');
        const page = await run(q.range(rows.length, rows.length + Math.min(PAGE, limit ? limit - rows.length : PAGE) - 1));
        rows.push(...page);
        if (!page.length || (limit && rows.length >= limit)) return rows;
      }
    },
    insert: (table, row) => changed(sb.from(table).insert(row).select()),
    update: (table, id, row) => changed(sb.from(table).update(row).eq('id', id).select()),
    remove: (table, id) => changed(sb.from(table).delete().eq('id', id).select()),
    rpc: (name, args = {}) => run(sb.rpc(name, args)),
    photo: {
      add: (id, blob) => run(sb.storage.from('photos').upload(id + '.jpg', blob, { contentType: 'image/jpeg' })),
      get: async (id) => URL.createObjectURL(await run(sb.storage.from('photos').download(id + '.jpg'))),
      remove: (id) => run(sb.storage.from('photos').remove([id + '.jpg'])),
    },
    token: async () => (await sb.auth.getSession()).data.session?.access_token,
    auth: {
      onChange: (fn) => sb.auth.onAuthStateChange((event, session) => fn(event, session?.user || null)),
      signIn: (email, password) => run(sb.auth.signInWithPassword({ email, password })),
      signUp: (email, password) => run(sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } })),
      // Google, Apple or Microsoft. Leaves this page and comes back signed in. Access still depends on the email.
      provider: (provider) => run(sb.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname, ...(provider === 'azure' && { scopes: 'email' }) } })),
      forgot: (email) => run(sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })),
      setPassword: (password) => run(sb.auth.updateUser({ password })),
      signOut: () => sb.auth.signOut(),
    },
  };
}

function demoDb() {
  const KEY = 'pikadon.demo.user';
  let notify = () => {};
  // The preview starts afresh on every visit, so its sign-in is kept in memory only.
  const memo = {}, store = PREVIEW ? { getItem: (k) => memo[k] || null, setItem: (k, v) => { memo[k] = v; }, removeItem: (k) => { delete memo[k]; } } : sessionStorage;
  const call = async (body) => {
    if (PREVIEW) try { return await PREVIEW.call(body); } catch (e) { throw clean(e); }
    let res;
    try {
      res = await fetch('/__demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { throw clean(e); }
    if (res.status === 404) throw new Error('Start the demo with: node pikadon/dev-server.mjs');
    const out = await res.json();
    if (out.error) throw clean(out.error);
    return out.data;
  };
  const as = (req) => call({ ...req, user: store.getItem(KEY) });
  const user = () => { const id = store.getItem(KEY); return id ? { id } : null; };
  return {
    select: (table, opts = {}) => as({ op: 'select', table, ...opts }),
    insert: (table, row) => as({ op: 'insert', table, row }),
    update: (table, id, row) => as({ op: 'update', table, id, row }),
    remove: (table, id) => as({ op: 'delete', table, id }),
    rpc: (name, args = {}) => as({ op: 'rpc', name, args }),
    photo: {
      add: async (id, blob) => as({ op: 'file', name: id + '.jpg', data: await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); }) }),
      get: (id) => as({ op: 'file', name: id + '.jpg' }),
      remove: (id) => as({ op: 'file', name: id + '.jpg', remove: true }),
    },
    auth: {
      onChange: (fn) => { notify = fn; queueMicrotask(() => fn('INITIAL_SESSION', user())); },
      demoUsers: () => call({ op: 'users' }),
      demoSignIn: (id) => { store.setItem(KEY, id); notify('SIGNED_IN', user()); },
      signOut: async () => { store.removeItem(KEY); notify('SIGNED_OUT', null); },
    },
  };
}

export const db = mode === 'live' ? liveDb() : mode === 'demo' ? demoDb() : null;

// A written summary for owners and managers. Only the sign-in is sent; the server reads the totals itself.
export const askNia = mode === 'live' && NIA_URL ? async () => {
  let res;
  try { res = await fetch(NIA_URL.replace(/\/+$/, '') + '/pikadon/summary', { method: 'POST', headers: { Authorization: 'Bearer ' + await db.token() } }); } catch { throw new Error('Nia could not be reached.'); }
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.text) throw new Error(out.error || 'Nia could not write a summary just now.');
  return out.text;
} : null;

// Rows for a list of ids, in batches that keep the request address short.
export async function selectIn(table, column, ids, opts = {}) {
  const batches = [];
  for (let i = 0; i < ids.length; i += 100) {
    batches.push(db.select(table, { ...opts, filters: [...(opts.filters || []), [column, 'in', ids.slice(i, i + 100)]] }));
  }
  return (await Promise.all(batches)).flat();
}
