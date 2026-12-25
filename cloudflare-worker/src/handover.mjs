// Handover packages: what NEXT built for a client, shared through a private link.
//
//  • The link holds a random 256-bit token (only its SHA-256 is stored). The
//    link alone shows nothing: the client also needs a passcode NEXT sends
//    separately. Wrong tries are counted in the database, atomically, by
//    handover_attempt() (see supabase-handover-packages.sql).
//  • Details and passwords are encrypted here with keys derived from
//    env.HANDOVER_KEY (32 random bytes, base64). Losing it loses the packages.
//  • Passwords are never part of the package response. Each is fetched on its
//    own when someone taps Reveal or Copy, and that is logged first.
//  • Staff routes are for env.PLATFORM_ADMINS only and are ALWAYS enforced;
//    AUTH_MODE = "warn" does not apply here.
// Never log request bodies, tokens, passcodes or decrypted values in this file.
import { isOperator } from './gate.mjs';
import { sbFetch, sbWrite } from './supabase.mjs';

const SESSION_MS = 30 * 60 * 1000;
const MAX_ITEMS = 60;
const MAX_BODY = 400 * 1024;
const SITE = 'https://nextos.nextafrica.ai';
const KINDS = ['supabase', 'github', 'hosting', 'domain', 'other', 'link', 'note'];
const ACCESS = ['', 'transferred', 'invited', 'password'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

class Refusal extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra || {}; }
}
const UNAVAILABLE = () => new Refusal(404, 'This link is not available. It may have been replaced or have expired. Please contact NEXT for a new one.', { state: 'unavailable' });

// ── Encoding and keys ──────────────────────────────────────────────────
const te = new TextEncoder(), td = new TextDecoder();
function b64u(bytes) {
  let s = ''; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64(text) {
  return Uint8Array.from(atob(String(text).trim().replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}
async function sha256(text) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function subkey(env, purpose) {
  let raw = null;
  try { raw = unb64(env.HANDOVER_KEY || ''); } catch (e) {}
  if (!raw || raw.length !== 32) throw new Refusal(503, 'Handover packages are not set up yet: the HANDOVER_KEY secret is missing or invalid on the Worker.');
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const how = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: te.encode('next-handover:' + purpose) };
  return purpose === 'encrypt'
    ? crypto.subtle.deriveKey(how, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    : crypto.subtle.deriveKey(how, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
}
// `label` ties each value to its package, item and field, so encrypted values
// cannot be swapped around inside the database.
async function seal(env, label, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(label) }, await subkey(env, 'encrypt'), te.encode(text));
  return 'h1.' + b64u(iv) + '.' + b64u(ct);
}
async function unseal(env, label, sealed) {
  const key = await subkey(env, 'encrypt');
  try {
    const [, iv, ct] = String(sealed).split('.');
    return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: te.encode(label) }, key, unb64(ct)));
  } catch (e) { throw new Refusal(500, 'This package could not be decrypted. Check that HANDOVER_KEY on the Worker has not changed.'); }
}

// ── Passcodes and sessions ─────────────────────────────────────────────
function newPasscode() {
  let out = '';
  while (out.length < 10) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 248) out += CODE_CHARS[b % CODE_CHARS.length]; // 248 = 8 × 31, no bias
  }
  return out.slice(0, 5) + '-' + out.slice(5);
}
const cleanPasscode = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40);
// Passcodes are random (~49 bits), never chosen by people, and keyed with a
// secret the database does not hold, so a keyed hash is enough here.
const passcodeText = (id, salt, code) => te.encode(id + ':' + salt + ':' + cleanPasscode(code));
async function hashPasscode(env, id, salt, code) {
  return b64u(await crypto.subtle.sign('HMAC', await subkey(env, 'passcode'), passcodeText(id, salt, code)));
}
async function passcodeMatches(env, pkg, code) {
  if (!pkg.passcode_hash || !pkg.passcode_salt) return false;
  return crypto.subtle.verify('HMAC', await subkey(env, 'passcode'), unb64(pkg.passcode_hash), passcodeText(pkg.id, pkg.passcode_salt, code));
}
async function newSession(env, pkg) {
  const until = Date.now() + SESSION_MS;
  const body = b64u(te.encode(JSON.stringify({ p: pkg.id, v: pkg.access_version, e: until })));
  return { session: body + '.' + b64u(await crypto.subtle.sign('HMAC', await subkey(env, 'session'), te.encode(body))), until };
}
async function readSession(env, token) {
  const ended = () => new Refusal(401, 'For your safety this page has locked again. Please enter your passcode.', { state: 'signed-out' });
  const key = await subkey(env, 'session');
  let s = null;
  try {
    const [body, sig] = String(token || '').split('.');
    if (await crypto.subtle.verify('HMAC', key, unb64(sig), te.encode(body))) s = JSON.parse(td.decode(unb64(body)));
  } catch (e) {}
  if (!s || !(s.e > Date.now())) throw ended();
  return s;
}

// ── Database helpers ───────────────────────────────────────────────────
async function getPackage(env, filter) {
  const rows = await sbFetch(env, '/handover_packages?' + filter + '&select=*&limit=1');
  return (rows && rows[0]) || null;
}
const isOpen = p => !!p && p.status === 'active' && !(p.expires_at && Date.parse(p.expires_at) <= Date.now());
const getItems = (env, id) => sbFetch(env, '/handover_items?package_id=eq.' + id + '&select=id,data_enc,secret_enc&order=position.asc');
const rpc = (env, name, args) => sbWrite(env, '/rpc/' + name, args);
async function logEvent(env, request, id, kind, actor, itemId) {
  await sbWrite(env, '/handover_events', {
    package_id: id, kind, actor, item_id: itemId || null,
    ip: (request.headers.get('CF-Connecting-IP') || '').slice(0, 64) || null,
    agent: (request.headers.get('User-Agent') || '').slice(0, 200) || null,
  }, 'POST', 'return=minimal');
}
async function readContents(env, pkg) {
  const details = JSON.parse(await unseal(env, 'details:' + pkg.id, pkg.details_enc));
  const items = [];
  for (const r of (await getItems(env, pkg.id)) || []) {
    items.push({ ...JSON.parse(await unseal(env, 'data:' + pkg.id + ':' + r.id, r.data_enc)), id: r.id, has_secret: !!r.secret_enc });
  }
  return { details, items };
}
async function readSecret(env, request, packageId, itemId, kind, actor) {
  if (!UUID.test(itemId || '')) throw new Refusal(400, 'Unknown item.');
  const rows = await sbFetch(env, '/handover_items?id=eq.' + itemId + '&package_id=eq.' + packageId + '&select=secret_enc');
  if (!rows || !rows[0] || !rows[0].secret_enc) throw new Refusal(404, 'There is no password saved for this item.');
  const secret = await unseal(env, 'secret:' + packageId + ':' + itemId, rows[0].secret_enc);
  await logEvent(env, request, packageId, kind, actor, itemId); // no log, no password
  return { secret };
}

// ── Client routes ──────────────────────────────────────────────────────
async function clientOpen(request, env, b) {
  const token = String(b.token || '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw UNAVAILABLE();
  const pkg = await getPackage(env, 'token_hash=eq.' + await sha256(token));
  if (!isOpen(pkg)) throw UNAVAILABLE();
  if (cleanPasscode(b.passcode).length !== 10) throw new Refusal(400, 'The passcode has 10 letters and numbers. Please check it and try again.', { state: 'format' });

  const frozen = () => new Refusal(423, 'This page has been locked after too many wrong passcodes. Please contact NEXT to unlock it.', { state: 'frozen' });
  const locked = until => new Refusal(429, 'Too many wrong passcodes. Please wait and try again later.', { state: 'locked', until });
  const turn = await rpc(env, 'handover_attempt', { p_id: pkg.id, p_access_version: pkg.access_version });
  if (turn.state === 'frozen') throw frozen();
  if (turn.state === 'locked') throw locked(turn.until);
  if (turn.state !== 'try') throw UNAVAILABLE();

  if (!await passcodeMatches(env, pkg, b.passcode)) {
    await logEvent(env, request, pkg.id, turn.frozen ? 'frozen' : turn.left === 0 ? 'locked' : 'wrong_passcode', 'client');
    if (turn.frozen) throw frozen();
    if (turn.left === 0) throw locked(turn.until);
    throw new Refusal(401, 'That passcode is not right. ' + turn.left + (turn.left === 1 ? ' try' : ' tries') + ' left.', { state: 'wrong', left: turn.left });
  }
  if (await rpc(env, 'handover_unlocked', { p_id: pkg.id, p_access_version: pkg.access_version }) !== true) throw UNAVAILABLE();
  const { details, items } = await readContents(env, pkg);
  await logEvent(env, request, pkg.id, 'opened', 'client');
  return {
    ...await newSession(env, pkg),
    details: { client_name: details.client_name, title: details.title, note: details.note },
    items, updated_at: pkg.updated_at,
  };
}
async function clientReveal(request, env, b) {
  const s = await readSession(env, b.session);
  const pkg = await getPackage(env, 'id=eq.' + s.p);
  // Checked every time, so revoking a link also shuts pages already open.
  if (!isOpen(pkg) || pkg.access_version !== s.v) throw UNAVAILABLE();
  return readSecret(env, request, pkg.id, b.item, 'revealed', 'client');
}

// ── Staff routes ───────────────────────────────────────────────────────
async function requireOperator(request, env) {
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new Refusal(401, 'Please sign in to NEXT OS.');
  const r = await fetch(env.SUPABASE_URL + '/auth/v1/user', { headers: { apikey: env.SUPABASE_KEY, Authorization: 'Bearer ' + token } });
  if (!r.ok) throw new Refusal(401, 'Your sign-in has expired. Please sign in again.');
  const u = await r.json();
  const email = String((u && u.email) || '').toLowerCase();
  if (!(u.email_confirmed_at || u.confirmed_at) || !isOperator(email, env)) throw new Refusal(403, 'This account is not allowed to manage handover packages.');
  return email;
}
const text = (v, max, name) => {
  const s = String(v == null ? '' : v).trim();
  if (s.length > max) throw new Refusal(400, name + ' is too long (at most ' + max + ' characters).');
  return s;
};
// Supabase keys that bypass all security must never reach a client.
function hasServiceKey(value) {
  if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(value)) return true;
  for (const m of value.matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)) {
    try { if (JSON.parse(td.decode(unb64(m[1]))).role === 'service_role') return true; } catch (e) {}
  }
  return false;
}
function cleanItem(raw) {
  const it = {
    kind: String(raw.kind || 'other'), access: String(raw.access || ''),
    label: text(raw.label, 120, 'An item name'), url: text(raw.url, 1000, 'A link'),
    username: text(raw.username, 320, 'A username'), note: text(raw.note, 4000, 'A note'),
  };
  if (KINDS.indexOf(it.kind) < 0 || ACCESS.indexOf(it.access) < 0) throw new Refusal(400, 'Unknown item type.');
  if (!it.label) throw new Refusal(400, 'Give every item a name.');
  if (it.url) {
    let ok = false; try { ok = /^https?:$/.test(new URL(it.url).protocol); } catch (e) {}
    if (!ok) throw new Refusal(400, 'The link for “' + it.label + '” must start with https://');
  }
  return it;
}
async function staffSave(request, env, b, me) {
  const isNew = !b.id;
  const id = isNew ? crypto.randomUUID() : String(b.id);
  if (!UUID.test(id)) throw new Refusal(400, 'Unknown package.');
  const d = b.details || {};
  const details = {
    client_name: text(d.client_name, 160, 'The client name'), title: text(d.title, 160, 'The title'),
    note: text(d.note, 4000, 'The welcome note'),
    client_email: text(d.client_email, 320, 'The client email'), client_phone: text(d.client_phone, 40, 'The client phone'),
  };
  if (!details.client_name) throw new Refusal(400, 'Enter the client name.');
  let expires = null;
  if (b.expires_at) {
    const t = Date.parse(b.expires_at);
    if (!isFinite(t)) throw new Refusal(400, 'The expiry date is not valid.');
    expires = new Date(t).toISOString();
  }
  const raws = Array.isArray(b.items) ? b.items : [];
  if (raws.length > MAX_ITEMS) throw new Refusal(400, 'A package can hold up to ' + MAX_ITEMS + ' items.');

  const items = [], ownLogins = [];
  for (const raw of raws) {
    const it = cleanItem(raw);
    const secret = raw.secret == null ? '' : String(raw.secret);
    if (secret.length > 4000) throw new Refusal(400, 'The password for “' + it.label + '” is too long.');
    if ([it.label, it.url, it.username, it.note, secret].some(hasServiceKey)) {
      throw new Refusal(422, '“' + it.label + '” contains a Supabase service-role key. That key bypasses all security, so it cannot be put in a package. Invite the client to the Supabase project instead.', { state: 'service-key' });
    }
    const keep = !secret && raw.keep_secret === true;
    const user = it.username.toLowerCase();
    if ((secret || keep) && (isOperator(user, env) || /@nextafrica\.ai$/.test(user))) ownLogins.push(it.label);
    const itemId = UUID.test(raw.id || '') ? String(raw.id).toLowerCase() : crypto.randomUUID();
    items.push({
      id: itemId, keep_secret: keep,
      data_enc: await seal(env, 'data:' + id.toLowerCase() + ':' + itemId, JSON.stringify(it)),
      secret_enc: secret ? await seal(env, 'secret:' + id.toLowerCase() + ':' + itemId, secret) : null,
    });
  }
  if (ownLogins.length && b.confirm_next_login !== true) {
    throw new Refusal(422, 'These look like NEXT’s own logins: ' + ownLogins.join(', ') + '. Share them only if they were made just for this client.', { state: 'confirm-next-login' });
  }
  let revision;
  try {
    revision = await rpc(env, 'handover_save', {
      p_id: id.toLowerCase(), p_revision: isNew ? 0 : (Number(b.revision) || -1), p_expires: expires, p_actor: me, p_items: items,
      p_details: await seal(env, 'details:' + id.toLowerCase(), JSON.stringify(details)),
    });
  } catch (e) {
    if (/handover_conflict/.test(String(e && e.message))) throw new Refusal(409, 'Someone else changed this package. Close it, open it again and redo your change.');
    throw e;
  }
  await logEvent(env, request, id, isNew ? 'created' : 'edited', me);
  return { id, revision };
}
const summary = p => ({
  id: p.id, status: p.status, expires_at: p.expires_at, revision: p.revision, created_at: p.created_at, updated_at: p.updated_at, updated_by: p.updated_by,
  has_link: !!p.token_hash, frozen: p.frozen, locked_until: p.locked_until, last_opened_at: p.last_opened_at,
});
async function staffPackage(env, id) {
  if (!UUID.test(id || '')) throw new Refusal(400, 'Unknown package.');
  const p = await getPackage(env, 'id=eq.' + id);
  if (!p) throw new Refusal(404, 'Package not found.');
  return p;
}
async function patchPackage(env, p, changes) {
  const rows = await sbWrite(env, '/handover_packages?id=eq.' + p.id + '&access_version=eq.' + p.access_version, changes, 'PATCH');
  if (!rows || !rows.length) throw new Refusal(409, 'Someone else just changed this link. Please try again.');
}
async function staffIssue(request, env, b, me) {
  const p = await staffPackage(env, b.id);
  if (p.expires_at && Date.parse(p.expires_at) <= Date.now()) throw new Refusal(400, 'This package has expired. Change its expiry date first.');
  // A draft or revoked package always gets a new link AND a new passcode.
  const what = p.status === 'active' && ['link', 'passcode'].indexOf(b.what) >= 0 ? b.what : 'both';
  const changes = { status: 'active', access_version: p.access_version + 1, failed_count: 0, lockouts: 0, locked_until: null, frozen: false };
  const out = {};
  if (what !== 'passcode') {
    const token = b64u(crypto.getRandomValues(new Uint8Array(32)));
    changes.token_hash = await sha256(token);
    out.link = SITE + '/handover.html#' + token; // after "#", so it never reaches server logs
  }
  if (what !== 'link') {
    out.passcode = newPasscode();
    changes.passcode_salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
    changes.passcode_hash = await hashPasscode(env, p.id, changes.passcode_salt, out.passcode);
  }
  await patchPackage(env, p, changes);
  await logEvent(env, request, p.id, { link: 'new_link', passcode: 'new_passcode', both: 'new_link_and_passcode' }[what], me);
  return out;
}

const CLIENT = { '/handover/open': clientOpen, '/handover/reveal': clientReveal };
const STAFF = {
  '/handover/staff/list': async (request, env) => {
    const rows = (await sbFetch(env, '/handover_packages?select=*&order=updated_at.desc&limit=500')) || [];
    const packages = [];
    for (const p of rows) {
      let d = { client_name: 'Could not decrypt', title: '' };
      try { d = JSON.parse(await unseal(env, 'details:' + p.id, p.details_enc)); } catch (e) { if (e.status === 503) throw e; }
      packages.push({ ...summary(p), client_name: d.client_name, title: d.title });
    }
    return { packages };
  },
  '/handover/staff/get': async (request, env, b) => {
    const p = await staffPackage(env, b.id);
    return { ...summary(p), ...await readContents(env, p) };
  },
  '/handover/staff/save': staffSave,
  '/handover/staff/issue': staffIssue,
  '/handover/staff/reveal': async (request, env, b, me) => readSecret(env, request, (await staffPackage(env, b.id)).id, b.item, 'revealed', me),
  '/handover/staff/revoke': async (request, env, b, me) => {
    const p = await staffPackage(env, b.id);
    await patchPackage(env, p, { status: 'revoked', access_version: p.access_version + 1, token_hash: null, passcode_hash: null, passcode_salt: null });
    await logEvent(env, request, p.id, 'revoked', me);
    return {};
  },
  '/handover/staff/unlock': async (request, env, b, me) => {
    const p = await staffPackage(env, b.id);
    await patchPackage(env, p, { failed_count: 0, lockouts: 0, locked_until: null, frozen: false });
    await logEvent(env, request, p.id, 'unlocked', me);
    return {};
  },
  '/handover/staff/events': async (request, env, b) => {
    const p = await staffPackage(env, b.id);
    return { events: (await sbFetch(env, '/handover_events?package_id=eq.' + p.id + '&select=at,kind,actor,item_id,ip,agent&order=at.desc&limit=200')) || [] };
  },
};

export async function handleHandover(request, env, url, cors) {
  const J = (o, status) => new Response(JSON.stringify(o), {
    status, headers: {
      ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff',
    },
  });
  try {
    const client = Object.hasOwn(CLIENT, url.pathname) && CLIENT[url.pathname];
    const staff = Object.hasOwn(STAFF, url.pathname) && STAFF[url.pathname];
    if (!client && !staff) throw new Refusal(404, 'Not found.');
    if (request.method !== 'POST') throw new Refusal(405, 'Use POST.');
    if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw new Refusal(503, 'The database is not configured on the Worker.');
    const me = staff ? await requireOperator(request, env) : '';
    await subkey(env, 'encrypt'); // fail early and clearly when the key is missing
    const raw = await request.text();
    if (raw.length > MAX_BODY) throw new Refusal(413, 'This package is too large.');
    let b = null; try { b = JSON.parse(raw); } catch (e) {}
    if (!b || typeof b !== 'object') throw new Refusal(400, 'Bad request.');
    return J({ ok: true, ...await (client || staff)(request, env, b, me) }, 200);
  } catch (e) {
    if (e instanceof Refusal) return J({ error: e.message, ...e.extra }, e.status);
    // Database errors can quote the request, so only the route and status are logged.
    const code = (String(e && e.message).match(/→ (\d{3})/) || [])[1] || (e && e.name) || 'error';
    console.error('[handover] ' + url.pathname + ' failed: ' + code);
    return J({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
