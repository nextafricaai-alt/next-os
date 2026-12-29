// Makes the public preview:  node pikadon/build-preview.mjs
// Writes web/pikadon-preview/ and web/childcare-app.html. Run it again after changing the SQL or sample data.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrations } from './local-db.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), WEB = path.resolve(HERE, '../web');
const OUT = path.join(WEB, 'pikadon-preview'), PG = path.join(HERE, 'node_modules/@electric-sql/pglite');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.join(OUT, 'pglite'), { recursive: true });

// The site tells browsers to keep scripts for a week, so each version gets its own folder name, made from its contents.
const text = (f) => readFileSync(f, 'utf8').replaceAll('\r\n', '\n'), files = {};
for (const f of ['preview.js', 'engine.mjs', 'sample-data.mjs']) {
  // .js names, because some web servers do not know .mjs
  files[f.replace('.mjs', '.js')] = text(path.join(HERE, f)).replace(/(from '\.\/[\w-]+)\.mjs'/g, "$1.js'").replaceAll("'./pglite/", "'../pglite/");
}
files['migrations.js'] = 'export const MIGRATIONS = ' + JSON.stringify(migrations().map(([f, sql]) => [f, sql.replaceAll('\r\n', '\n')])) + ';\n';
const APP = path.join(WEB, 'pikadon');
for (const f of readdirSync(APP, { recursive: true }).map((x) => x.replaceAll('\\', '/')).sort()) {
  if (statSync(path.join(APP, f)).isDirectory() || /\.(md|html)$|^manifest\.json$|^vendor\/supabase\.js$/.test(f)) continue;
  files['app/' + f] = f.endsWith('.woff2') ? readFileSync(path.join(APP, f)) : text(path.join(APP, f));
}
const hash = createHash('sha256');
for (const [f, body] of Object.entries(files)) hash.update(f).update(body);
const DIR = 'v-' + hash.digest('hex').slice(0, 10);
for (const [f, body] of Object.entries(files)) {
  mkdirSync(path.dirname(path.join(OUT, DIR, f)), { recursive: true });
  writeFileSync(path.join(OUT, DIR, f), body);
}

// The browser half of PGlite: index.js and every chunk it needs.
const seen = new Set(), copy = (f) => {
  if (seen.has(f)) return;
  seen.add(f);
  const s = readFileSync(path.join(PG, 'dist', f), 'utf8').replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n');
  writeFileSync(path.join(OUT, 'pglite', f), s);
  for (const m of s.matchAll(/(?:from|import)"\.\/(chunk-\w+\.js)"/g)) copy(m[1]);
};
copy('index.js');
for (const f of ['pglite.wasm', 'initdb.wasm', 'pglite.data']) writeFileSync(path.join(OUT, 'pglite', f + '.bin'), gzipSync(readFileSync(path.join(PG, 'dist', f)), { level: 9 }));
cpSync(path.join(PG, 'LICENSE'), path.join(OUT, 'pglite', 'LICENSE.txt'));

// Same page as the app, with its files one folder down and the preview started first.
let page = readFileSync(path.join(WEB, 'pikadon/index.html'), 'utf8').replaceAll('\r\n', '\n');
const swap = (a, b) => { if (!page.includes(a)) throw new Error('index.html changed: ' + a); page = page.replace(a, b); };
swap(/connect-src [^;]*;/.exec(page)[0], "connect-src 'self'; script-src 'self' 'wasm-unsafe-eval';");
swap('<title>Pikadon</title>', '<title>Pikadon preview</title>');
swap('  <link rel="manifest" href="manifest.json">\n', '');
for (const f of ['icon.svg', 'fonts/nunito-400_800.woff2', 'styles.css']) swap(`href="${f}"`, `href="pikadon-preview/${DIR}/app/${f}"`);
swap('  <script src="vendor/supabase.js"></script>\n', `  <script type="module" src="pikadon-preview/${DIR}/preview.js"></script>\n`);
swap('src="js/app.js"', `src="pikadon-preview/${DIR}/app/js/app.js"`);
writeFileSync(path.join(WEB, 'childcare-app.html'), page);
console.log('Preview written to web/childcare-app.html and web/pikadon-preview/');
