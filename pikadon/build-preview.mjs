// Makes the public preview:  node pikadon/build-preview.mjs
// Writes web/pikadon-preview/ and web/childcare-app.html. Run it again after changing the SQL or sample data.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrations } from './local-db.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), WEB = path.resolve(HERE, '../web');
const OUT = path.join(WEB, 'pikadon-preview'), PG = path.join(HERE, 'node_modules/@electric-sql/pglite');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.join(OUT, 'pglite'), { recursive: true });

for (const f of ['preview.js', 'engine.mjs', 'sample-data.mjs']) {
  // .js names, because some web servers do not know .mjs
  writeFileSync(path.join(OUT, f.replace('.mjs', '.js')), readFileSync(path.join(HERE, f), 'utf8').replaceAll('\r\n', '\n').replace(/(from '\.\/[\w-]+)\.mjs'/g, "$1.js'"));
}
writeFileSync(path.join(OUT, 'migrations.js'), 'export const MIGRATIONS = ' + JSON.stringify(migrations().map(([f, sql]) => [f, sql.replaceAll('\r\n', '\n')])) + ';\n');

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
for (const f of ['icon.svg', 'fonts/nunito-400_800.woff2', 'styles.css']) swap(`href="${f}"`, `href="pikadon/${f}"`);
swap('  <script src="vendor/supabase.js"></script>\n', '  <script type="module" src="pikadon-preview/preview.js"></script>\n');
swap('src="js/app.js"', 'src="pikadon/js/app.js"');
writeFileSync(path.join(WEB, 'childcare-app.html'), page);
console.log('Preview written to web/childcare-app.html and web/pikadon-preview/');
