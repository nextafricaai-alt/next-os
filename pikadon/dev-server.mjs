// Local Pikadon demo: node pikadon/dev-server.mjs   (add --reset to start again)
// Serves web/pikadon and runs the real database rules on sample data, on this computer only.
import http from 'node:http';
import path from 'node:path';
import { createReadStream, statSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, runAs } from './local-db.mjs';
import { seed } from './sample-data.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '../web/pikadon');
const DATA = path.join(HERE, '.demo-data');
const PORT = Number(process.env.PORT) || 3100;
if (process.argv.includes('--reset')) rmSync(DATA, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });
const { pg, fresh } = await openDb(DATA);
if (fresh) await seed(pg);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.md': 'text/plain', '.woff2': 'font/woff2' };
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

async function api(req, res) {
  let body = '';
  for await (const part of req) body += part;
  let out;
  try {
    const r = JSON.parse(body);
    out = { data: r.op === 'users'
      ? (await pg.query(`select m.user_id as id, m.full_name, initcap(m.role) as role, c.name as centre from members m left join centres c on c.id = m.centre_id
           where m.user_id is not null and m.active order by array_position(array['owner','manager','staff'], m.role), m.full_name`)).rows.concat((await pg.query(`select distinct on (u.id) u.id, k.full_name, 'Parent' as role, c.first_name as centre
           from child_contacts k join auth.users u on lower(u.email) = lower(k.email) join children c on c.id = k.child_id where k.app_access`)).rows)
      : await runAs(pg, r.user, r) };
  } catch (e) { out = { error: e.message }; }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
}

http.createServer((req, res) => {
  if (!HOSTS.has(req.headers.host)) { res.writeHead(403); return res.end(); }
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/__demo' && req.method === 'POST' && req.headers['content-type'] === 'application/json') return api(req, res);
  const file = path.join(WEB, url === '/' ? 'index.html' : url);
  let info;
  try { info = statSync(file); } catch {}
  if (!file.startsWith(WEB + path.sep) || !info?.isFile()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': (TYPES[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-store' });
  createReadStream(file).pipe(res);
}).listen(PORT, 'localhost', () => console.log(`Pikadon demo: http://localhost:${PORT}`));
