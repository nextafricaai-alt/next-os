// Handover packages: the link alone shows nothing, wrong passcodes lock the
// page, revoked/expired/replaced links stop working (also for pages already
// open), only confirmed operators manage packages (even in "warn" mode), and
// nothing readable reaches the database or the logs. Dummy data only.
const USERS = {
  'tok-op':   { email: 'op@next.ug', email_confirmed_at: '2026-01-01' },
  'tok-new':  { email: 'op@next.ug', email_confirmed_at: null },
  'tok-head': { email: 'head@school.ug', email_confirmed_at: '2026-01-01' },
};
const DB = { packages: [], items: [], events: [] };
let clock = 0; const now = () => Date.now() + clock;
const RPC = { // same rules as supabase-handover-packages.sql
  handover_save(a) {
    let p = DB.packages.find(x => x.id === a.p_id);
    if (a.p_revision === 0) DB.packages.push(p = { id: a.p_id, status: 'draft', revision: 1, access_version: 1, failed_count: 0, lockouts: 0, locked_until: null, frozen: false, token_hash: null });
    else { if (!p || p.revision !== a.p_revision) throw 'handover_conflict'; p.revision++; }
    Object.assign(p, { details_enc: a.p_details, expires_at: a.p_expires, updated_by: a.p_actor });
    const old = DB.items.filter(i => i.package_id === p.id);
    DB.items = DB.items.filter(i => i.package_id !== p.id).concat(a.p_items.map(i => ({ id: i.id, package_id: p.id, data_enc: i.data_enc, secret_enc: i.keep_secret ? (old.find(o => o.id === i.id) || {}).secret_enc || null : i.secret_enc })));
    return p.revision;
  },
  handover_attempt(a) {
    const p = DB.packages.find(x => x.id === a.p_id);
    if (!p || p.status !== 'active' || p.access_version !== a.p_access_version || (p.expires_at && Date.parse(p.expires_at) <= now())) return { state: 'unavailable' };
    if (p.frozen) return { state: 'frozen' };
    if (p.locked_until && Date.parse(p.locked_until) > now()) return { state: 'locked', until: p.locked_until };
    if (++p.failed_count >= 5) { p.failed_count = 0; p.lockouts++; p.locked_until = new Date(now() + 9e5).toISOString(); p.frozen = p.lockouts >= 3; return { state: 'try', left: 0, until: p.locked_until, frozen: p.frozen }; }
    return { state: 'try', left: 5 - p.failed_count, frozen: false };
  },
  handover_unlocked(a) {
    const p = DB.packages.find(x => x.id === a.p_id && x.access_version === a.p_access_version && x.status === 'active');
    if (p) Object.assign(p, { failed_count: 0, lockouts: 0, locked_until: null, frozen: false }); return !!p;
  },
};
let sent = [], breakLog = false;
globalThis.fetch = async (u, o = {}) => {
  u = decodeURIComponent(String(u)); const h = o.headers || {}; const J = (x, s = 200) => new Response(JSON.stringify(x), { status: s });
  if (u.endsWith('/auth/v1/user')) { const x = USERS[(h.Authorization || '').replace('Bearer ', '')]; return x ? J(x) : J({}, 401); }
  sent.push(u + ' ' + (o.body || ''));
  const body = o.body ? JSON.parse(o.body) : null; let m;
  if ((m = u.match(/\/rpc\/(\w+)$/))) { try { return J(RPC[m[1]](body)); } catch (e) { return J({ message: String(e) }, 400); } }
  m = u.match(/\/rest\/v1\/handover_(packages|items|events)\??(.*)$/); const q = [...new URLSearchParams(m[2])].filter(([, v]) => v.startsWith('eq.'));
  if (o.method === 'POST') { if (breakLog) return J({}, 500); DB[m[1]].push(body); return new Response(null, { status: 201 }); }
  const rows = DB[m[1]].filter(r => q.every(([k, v]) => String(r[k]) === v.slice(3)));
  if (o.method === 'PATCH') rows.forEach(r => Object.assign(r, body));
  return J(rows);
};
const logs = []; for (const k of ['log', 'warn', 'error']) console[k] = (...a) => logs.push(a.join(' '));
const { default: worker } = await import('../sentinel-worker.js');
const env = { SUPABASE_URL: 'https://sb.test', SUPABASE_KEY: 'svc', PLATFORM_ADMINS: 'op@next.ug', AUTH_MODE: 'warn', HANDOVER_KEY: btoa('0123456789abcdef0123456789abcdef') };
let last;
async function call(path, body, tok, e = env, method = 'POST') {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': '9.9.9.9' }; if (tok) headers.Authorization = 'Bearer ' + tok;
  last = await worker.fetch(new Request('https://w.test/handover/' + path, { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined }), e);
  return { status: last.status, ...await last.json() };
}
const out = (l, r) => process.stdout.write(l.padEnd(50) + (typeof r === 'string' ? r : JSON.stringify(r)) + '\n');
const brief = r => r.status + ' ' + (r.state ? '[' + r.state + '] ' : '') + (r.error || 'ok');
const PW = 'Dummy-Password-1!', NOTE = 'Dummy private note';
const details = { client_name: 'Dummy Client', title: 'Website', note: NOTE, client_email: 'c@dummy.test' };
const items = [{ kind: 'hosting', label: 'Hosting', url: 'https://host.test', username: 'dummy@client.test', access: 'password', secret: PW }, { kind: 'supabase', label: 'Database', access: 'invited' }];

// Who may manage packages
out('staff list, no sign-in (warn mode)', brief(await call('staff/list', {})));
out('staff list, bad sign-in', brief(await call('staff/list', {}, 'nope')));
out('staff list, school head', brief(await call('staff/list', {}, 'tok-head')));
out('staff list, operator email not confirmed', brief(await call('staff/list', {}, 'tok-new')));
for (const r of ['get', 'save', 'issue', 'reveal', 'revoke', 'unlock', 'events']) out('staff ' + r + ', no sign-in', String((await call('staff/' + r, {})).status));
out('operator, HANDOVER_KEY missing', brief(await call('staff/list', {}, 'tok-op', { ...env, HANDOVER_KEY: '' })));
out('operator, HANDOVER_KEY too short', brief(await call('staff/list', {}, 'tok-op', { ...env, HANDOVER_KEY: 'abcd' })));
out('GET is refused', brief(await call('open', null, null, env, 'GET')));

// Create and edit
const op = (p, b) => call('staff/' + p, b, 'tok-op');
out('no client name', brief(await op('save', { details: {}, items: [] })));
out('javascript: link', brief(await op('save', { details, items: [{ label: 'X', url: 'javascript:alert(1)' }] })));
const svc = 'eyJhbGciOiJIUzI1NiJ9.' + btoa(JSON.stringify({ role: 'service_role' })).replace(/=/g, '') + '.c2ln';
out('service-role key in password', (await op('save', { details, items: [{ label: 'Key', secret: svc }] })).state);
out('service-role key in note', (await op('save', { details, items: [{ label: 'Key', note: 'use ' + svc }] })).state);
out('new-style secret key', (await op('save', { details, items: [{ label: 'Key', secret: 'sb_secret_dummydummy' }] })).state);
out('NEXT login needs a second yes', (await op('save', { details, items: [{ label: 'Admin', username: 'op@next.ug', secret: 'x' }] })).state);
const made = await op('save', { details, items }); const id = made.id; out('create', brief(made));
let got = await op('get', { id });
out('staff get: password not included', { items: got.items.map(i => [i.label, i.has_secret]), leaked: JSON.stringify(got).includes(PW) });
out('edit, keep password', brief(await op('save', { id, revision: 1, details, items: got.items.map(i => ({ ...i, keep_secret: true })) })));
out('edit from an old copy', brief(await op('save', { id, revision: 1, details, items: [] })));
got = await op('get', { id }); const hosting = got.items[0].id;
out('staff reveal', (await op('reveal', { id, item: hosting })).secret === PW);
out('nothing readable in the database', ![PW, NOTE, 'Dummy Client', 'dummy@client.test'].some(x => (JSON.stringify(DB) + sent.join()).includes(x)));

// Link and passcode
let share = await op('issue', { id }); const tokenOf = l => l.split('#')[1]; let token = tokenOf(share.link);
out('link shape', /^https:\/\/nextos\.nextafrica\.ai\/handover\.html#[\w-]{43}$/.test(share.link));
out('passcode shape', /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(share.passcode));
out('link and passcode are not stored', !(JSON.stringify(DB) + sent.join()).includes(token) && !JSON.stringify(DB).includes(share.passcode));
const open = (t, passcode) => call('open', { token: t, passcode });
out('link without passcode', brief(await open(token, '')));
out('unknown link', brief(await open('A'.repeat(43), share.passcode)));
out('wrong passcode', brief(await open(token, 'AAAAA-AAAAA')));
let ok = await open(token, share.passcode.toLowerCase().replace('-', ' ')); out('right passcode (typed loosely)', brief(ok));
out('client page data', { d: ok.details, items: ok.items.map(i => [i.label, i.has_secret]), leaked: JSON.stringify(ok).includes(PW) });
out('headers', ['cache-control', 'referrer-policy', 'x-robots-tag'].map(h => last.headers.get(h)).join(' | '));
out('client reveal', (await call('reveal', { session: ok.session, item: hosting })).secret === PW);
out('reveal, item without password', brief(await call('reveal', { session: ok.session, item: got.items[1].id })));
out('reveal, no session', brief(await call('reveal', { item: hosting })));
out('reveal, changed session', brief(await call('reveal', { session: 'x' + ok.session, item: hosting })));
const other = await op('save', { details, items: [{ label: 'Other', secret: 'other' }] }); const otherItem = (await op('get', { id: other.id })).items[0].id;
out('reveal, item of another client', brief(await call('reveal', { session: ok.session, item: otherItem })));
breakLog = true; const unlogged = await call('reveal', { session: ok.session, item: hosting }); breakLog = false;
out('reveal is refused when it cannot be logged', unlogged.status + ' ' + ('secret' in unlogged));
const realNow = Date.now; Date.now = () => realNow() + 31 * 60000; out('reveal after 31 minutes', (await call('reveal', { session: ok.session, item: hosting })).state); Date.now = realNow;

// Lockout
for (let round = 1; round <= 3; round++) {
  const r = []; for (let i = 0; i < 5; i++) r.push((await open(token, 'AAAAA-AAAAA')).state); out('5 wrong tries, round ' + round, r.join(' '));
  out('  right passcode while locked', (await open(token, share.passcode)).state); clock += 16 * 60000;
}
out('still frozen later', brief(await open(token, share.passcode)));
await op('unlock', { id }); ok = await open(token, share.passcode); out('staff unlock, right passcode', brief(ok));
const many = await Promise.all(Array.from({ length: 20 }, () => open(token, 'AAAAA-AAAAA')));
out('20 wrong tries at once: checked / refused', many.filter(r => r.state === 'wrong').length + 1 + ' / ' + (many.filter(r => r.state === 'locked').length - 1));
await op('unlock', { id });

// Replace, expire, revoke
const newCode = await op('issue', { id, what: 'passcode' }); out('new passcode only', Object.keys(newCode).filter(k => !['status', 'ok'].includes(k)).join());
out('  old passcode', (await open(token, share.passcode)).state); out('  page opened before', (await call('reveal', { session: ok.session, item: hosting })).state);
ok = await open(token, newCode.passcode); out('  new passcode', brief(ok));
const newLink = await op('issue', { id, what: 'link' }); out('new link: old link', (await open(token, newCode.passcode)).state);
token = tokenOf(newLink.link); ok = await open(token, newCode.passcode); out('new link: new link', brief(ok));
const rev = (await op('get', { id })).revision;
await op('save', { id, revision: rev, details, items: [{ ...got.items[0], keep_secret: true }], expires_at: '2020-01-01' });
out('expired: open', (await open(token, newCode.passcode)).state); out('expired: page already open', (await call('reveal', { session: ok.session, item: hosting })).state);
out('expired: cannot issue', brief(await op('issue', { id })));
await op('save', { id, revision: rev + 1, details, items: [{ ...got.items[0], keep_secret: true }] }); ok = await open(token, newCode.passcode); out('expiry removed', brief(ok));
await op('revoke', { id }); out('revoked: open', (await open(token, newCode.passcode)).state); out('revoked: page already open', (await call('reveal', { session: ok.session, item: hosting })).state);
const again = await op('issue', { id, what: 'link' }); out('share again gives both', !!(again.link && again.passcode));
out('access history', [...new Set(DB.events.filter(e => e.package_id === id).map(e => e.kind + (e.actor === 'client' ? '' : '*')))].join(' '));
const allLogs = logs.join('\n'); out('nothing private in the logs', ![PW, NOTE, token, share.passcode, ok.session].some(x => allLogs.includes(x)));
