// Runs the browser's real Supabase code against a stand-in for Supabase's web address.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import vm from 'node:vm';

const WEB = fileURLToPath(new URL('../../web/pikadon/', import.meta.url));
let mod, calls, reply;

before(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pikadon-'));
  mkdirSync(path.join(dir, 'js'));
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  writeFileSync(path.join(dir, 'config.js'), `export const SUPABASE_URL='https://test.supabase.co'; export const SUPABASE_ANON_KEY='anon'; export const NIA_URL='https://nia.test/';`);
  copyFileSync(path.join(WEB, 'js/db.js'), path.join(dir, 'js/db.js'));
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: new URL(String(url)), init });
    const [status, body] = reply(new URL(String(url)), init);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  globalThis.location = { hostname: 'pikadon.example', origin: 'https://pikadon.example', pathname: '/' };
  globalThis.window = globalThis;
  vm.runInThisContext(readFileSync(path.join(WEB, 'vendor/supabase.js'), 'utf8'));
  mod = await import(pathToFileURL(path.join(dir, 'js/db.js')));
  calls = [];
});

test('uses the live project when one is configured', () => assert.equal(mod.mode, 'live'));

test('reads every page, even when the server returns fewer rows than asked', async () => {
  const all = Array.from({ length: 1201 }, (_, i) => ({ id: i }));
  calls = [];
  reply = (u) => { const o = Number(u.searchParams.get('offset') || 0); return [200, all.slice(o, o + 500)]; };
  const rows = await mod.db.select('child_allergies', { filters: [['day', 'gte', '2026-01-01'], ['signed_out_at', 'is_null']] });
  assert.equal(rows.length, 1201);
  const q = calls[0].url.searchParams;
  assert.equal(q.get('day'), 'gte.2026-01-01');
  assert.equal(q.get('signed_out_at'), 'is.null');
  assert.equal(q.get('order'), 'id.asc');
});

test('respects a limit, and splits long id lists', async () => {
  reply = () => [200, Array.from({ length: 100 }, (_, i) => ({ id: i }))];
  assert.equal((await mod.db.select('audit_log', { limit: 100, order: 'at', desc: true })).length, 100);
  calls = [];
  reply = () => [200, []];
  await mod.selectIn('child_contacts', 'child_id', Array.from({ length: 250 }, (_, i) => 'c' + i));
  assert.equal(calls.length, 3);
  assert.match(calls[0].url.searchParams.get('child_id'), /^in\.\(c0,c1,/);
});

test('a change that touches nothing is reported as a failure', async () => {
  reply = () => [200, []];
  await assert.rejects(mod.db.update('children', 'x', { first_name: 'A' }), /may not have permission/);
});

test('database messages reach the screen, technical ones are translated', async () => {
  reply = () => [400, { message: 'Check the identity of the person collecting first.', code: 'P0001' }];
  await assert.rejects(mod.db.rpc('sign_out', { p_child: 'x' }), /Check the identity/);
  assert.equal(calls.at(-1).url.pathname, '/rest/v1/rpc/sign_out');
  reply = () => [403, { message: 'new row violates row-level security policy', code: '42501' }];
  await assert.rejects(mod.db.insert('rooms', {}), /do not have permission/);
});

test('asking Nia sends no data, and a failure is reported plainly', async () => {
  calls = []; reply = () => [200, { text: 'All fine.' }];
  assert.equal(await mod.askNia(), 'All fine.');
  assert.equal(calls.at(-1).url.href, 'https://nia.test/pikadon/summary');
  assert.equal(calls.at(-1).init.body, undefined);
  reply = () => [503, { error: 'Nia is not connected to Pikadon yet.' }];
  await assert.rejects(mod.askNia(), /not connected/);
});
