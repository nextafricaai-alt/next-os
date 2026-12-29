// Makes the folder and zip that go on the website at /app:  node pikadon/build-app.mjs
// It only writes to pikadon/dist. Nothing is uploaded. See pikadon/WEBSITE.md for the steps.
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../web/pikadon/config.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '../web/pikadon'), DIST = path.join(HERE, 'dist');

// The key must be the public one. A service_role key here would open every child's record to anyone.
const role = (key) => { try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role; } catch { return ''; } };
if (SUPABASE_ANON_KEY && (role(SUPABASE_ANON_KEY) === 'service_role' || SUPABASE_ANON_KEY.startsWith('sb_secret_'))) {
  console.error('STOPPED: config.js holds a secret key. Use the anon (public) key.'); process.exit(1);
}
const ready = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(SUPABASE_URL) && !!SUPABASE_ANON_KEY;
const name = ready ? 'app' : 'app-NOT-READY';

rmSync(DIST, { recursive: true, force: true });
const out = path.join(DIST, 'app');
mkdirSync(DIST);
cpSync(WEB, out, { recursive: true, filter: (f) => !f.endsWith('.md') && !path.basename(f).startsWith('_') });
writeFileSync(path.join(out, '.htaccess'), `# Pikadon app at /app
Options -Indexes
DirectoryIndex index.html
AddType font/woff2 .woff2
<IfModule mod_headers.c>
  # Always ask for the newest version, so an update reaches everyone at once.
  Header set Cache-Control "no-cache"
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "DENY"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
</IfModule>
<IfModule mod_rewrite.c>
  RewriteEngine On
  RewriteCond %{REQUEST_FILENAME} -f [OR]
  RewriteCond %{REQUEST_FILENAME} -d
  RewriteRule ^ - [L]
  # Missing files are missing. Old Pikadon OS bookmarks such as /app/branch open the new app.
  RewriteRule \\.[a-z0-9]+$ - [R=404,L]
  RewriteRule ^ /app/ [R=302,L]
</IfModule>
`);
const zip = path.join(DIST, name + '.zip');
if (process.platform === 'win32') execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-cf', zip, 'app'], { cwd: DIST });
else execFileSync('zip', ['-qr', zip, 'app'], { cwd: DIST });
if (!existsSync(zip)) throw new Error('The zip was not made.');
console.log(ready ? `Ready to upload: ${zip}` : `Made ${zip}\nNOT READY: add SUPABASE_URL and SUPABASE_ANON_KEY to web/pikadon/config.js, then run this again.\nUploaded as it is, nobody could sign in.`);
