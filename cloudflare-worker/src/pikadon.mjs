// Pikadon (childcare) link. Pikadon has its own database; NEXT OS only ever
// receives totals, never the name of a child, parent or member of staff.
//
//  GET  /pikadon/fleet    totals for the NEXT OS fleet card. Operators only,
//                         always enforced (AUTH_MODE = "warn" does not apply).
//  POST /pikadon/summary  a short written summary for a Pikadon owner or
//                         manager. The caller's own Pikadon sign-in decides
//                         which centres are read; nothing in the request body
//                         is used, so nobody can put their own text in a prompt.
//
// Worker secrets: PIKADON_URL, PIKADON_ANON_KEY (both public values) and
// PIKADON_LINK_KEY (made in Pikadon > Overview > NEXT OS). Until they are set,
// these routes say so and nothing else changes.
import { isOperator } from './gate.mjs';

const LABELS = {
  enrolled: 'children enrolled', capacity: 'places', waiting: 'enquiries and waiting list', expected_today: 'children expected today', came_today: 'children who came today',
  received_week: 'money received in the last 7 days', received_month: 'money received this month', spent_month: 'money spent this month', overdue: 'money overdue from families',
  families_overdue_21: 'families more than 21 days overdue', not_invoiced: 'care given but not invoiced yet', not_banked: 'payments not confirmed at the bank',
  incidents_30: 'incidents in 30 days', serious_30: 'serious incidents in 30 days', parents_not_told: 'incidents where the parent has not been told', doses_unsettled: 'medicine doses without a second staff signature',
  expired: 'licences or certificates expired', expiring_15: 'licences or certificates expiring within 15 days', expiring_60: 'licences or certificates expiring in 16 to 60 days',
  updates_rate: '% of parent updates sent in the last 7 days', cleaning_rate: '% of daily cleaning signed in the last 7 days', drills_late: 'safety drills overdue',
  low_stock: 'stock items low', open_repairs: 'repairs open', spending_waiting: 'spending requests waiting', leave_waiting: 'leave requests waiting', unread_messages: 'parent messages unread',
};
const SYSTEM = 'You are Nia. You write a short summary for the owner of a childcare business, from the figures given. Write at most 110 words in plain, everyday English. '
  + 'Start with what needs action today, most serious first: child safety, then medicine, then expired licences, then money. Then one sentence on how things are going. '
  + 'Use only the figures given and copy each number exactly. Never work out, estimate or compare a number that is not there, and do not write numbers as words. If nothing needs action, say so. No headings, lists or markdown.';

const written = new Map(); // same figures, same text, for 10 minutes
async function rpc(env, name, args, bearer) {
  const r = await fetch(env.PIKADON_URL.replace(/\/+$/, '') + '/rest/v1/rpc/' + name, {
    method: 'POST', headers: { apikey: env.PIKADON_ANON_KEY, Authorization: 'Bearer ' + (bearer || env.PIKADON_ANON_KEY), 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  });
  return r.ok ? r.json() : null;
}
const digits = (s) => (String(s).match(/\d[\d,.]*/g) || []).map((x) => x.replace(/,/g, '').replace(/\.+$/, ''));

export async function handlePikadon(request, env, url, cors, generate) {
  const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  try {
    if (url.pathname === '/pikadon/fleet' && request.method === 'GET') {
      if (!token) return J({ error: 'Please sign in to NEXT OS.' }, 401);
      const r = await fetch(env.SUPABASE_URL + '/auth/v1/user', { headers: { apikey: env.SUPABASE_KEY, Authorization: 'Bearer ' + token } });
      if (!r.ok) return J({ error: 'Your sign-in has expired. Please sign in again.' }, 401);
      const u = await r.json();
      if (!(u.email_confirmed_at || u.confirmed_at) || !isOperator(String(u.email || '').toLowerCase(), env)) return J({ error: 'Only NEXT OS operators can see this.' }, 403);
      if (!env.PIKADON_URL || !env.PIKADON_ANON_KEY || !env.PIKADON_LINK_KEY) return J({ error: 'Pikadon is not connected yet.' }, 503);
      const centres = await rpc(env, 'fleet_summary', { p_key: env.PIKADON_LINK_KEY });
      return centres ? J({ centres }) : J({ error: 'Pikadon refused the link. Make a new key in Pikadon.' }, 502);
    }
    if (url.pathname === '/pikadon/summary' && request.method === 'POST') {
      if (!token) return J({ error: 'Please sign in to Pikadon.' }, 401);
      if (!env.PIKADON_URL || !env.PIKADON_ANON_KEY) return J({ error: 'Nia is not connected to Pikadon yet.' }, 503);
      const centres = await rpc(env, 'owner_dashboard', {}, token);
      if (!Array.isArray(centres) || !centres.length) return J({ error: 'Only owners and managers can use this.' }, 403);
      const facts = centres.map((c, i) => 'Centre ' + (centres.length > 1 ? i + 1 + ', ' : '') + JSON.stringify(c.name) + ' (money in ' + c.currency + '):\n'
        + Object.entries(LABELS).filter(([k]) => c[k] !== null && c[k] !== undefined).map(([k, t]) => '- ' + t + ': ' + Number(c[k])).join('\n')).join('\n\n');
      const hit = written.get(facts);
      if (hit && hit.until > Date.now()) return J({ text: hit.text });
      const text = String(await generate(env, SYSTEM, facts, 400, 0.2) || '').trim();
      // A number that is not in the figures means the text cannot be trusted.
      const known = new Set(digits(facts));
      if (!text || digits(text).some((n) => !known.has(n))) return J({ error: 'Nia could not write a reliable summary just now.' }, 502);
      if (written.size > 200) written.clear();
      written.set(facts, { text, until: Date.now() + 600000 });
      return J({ text });
    }
    return J({ error: 'Not found.' }, 404);
  } catch (e) {
    console.error('pikadon: ' + url.pathname + ' failed'); // no details: errors can quote the request
    return J({ error: 'Pikadon could not be reached. Try again shortly.' }, 502);
  }
}
