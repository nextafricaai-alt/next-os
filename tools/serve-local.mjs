// Local preview of NEXT OS, laid out like the Hostinger deploy:
// web/ is the site root, plus the root files that
// .github/workflows/deploy-hostinger.yml copies in beside it.
// Port 3000 because the Worker's ALLOWED_ORIGINS includes http://localhost:3000.
// NOTE: the page talks to the LIVE Worker and Supabase. Saves are real.
import http from 'node:http';
import path from 'node:path';
import { createReadStream, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(REPO, 'web');
const PORT = Number(process.env.PORT) || 3000;

// Keep in step with "Assemble site files" in deploy-hostinger.yml.
const EXTRA = new Set([
  'NEXT OS.html', 'client-form.html', 'os-data.jsx', 'os-notify.jsx',
  'os-comms.jsx', 'os-childcare.jsx', 'school-onboarding.html',
  'discovery/discovery.html', 'discovery/website-packages.html',
  'discovery/NEXT-Website-Package-Questionnaire.pdf',
]);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.jsx': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.pdf': 'application/pdf',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4',
};

const stat = (p) => { try { return statSync(p); } catch { return null; } };

http.createServer((req, res) => {
  const fail = (code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain' }); res.end(msg); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Method not allowed');

  let rel;
  try { rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''); }
  catch { return fail(400, 'Bad request'); }

  // Root copies win, as they do when the deploy copies them over web/.
  let file = path.join(EXTRA.has(rel) ? REPO : WEB, rel);
  if (file !== WEB && !file.startsWith(WEB + path.sep) && !EXTRA.has(rel)) return fail(403, 'Forbidden');

  let info = stat(file);
  if (info?.isDirectory()) {
    if (rel && !rel.endsWith('/')) { res.writeHead(302, { Location: encodeURI('/' + rel + '/') }); return res.end(); }
    file = path.join(file, 'index.html');
    info = stat(file);
  }
  if (!info?.isFile()) { console.log('404 /' + rel); return fail(404, 'Not found'); }

  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}).listen(PORT, 'localhost', () => console.log(`NEXT OS: http://localhost:${PORT}`));
