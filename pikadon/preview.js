// The public preview. Runs the real Pikadon rules on invented data inside this browser tab.
// It talks to no server and forgets everything on refresh. Built by pikadon/build-preview.mjs.
import { PGlite } from './pglite/index.js';
import { prepare, runAs, demoUsers } from './engine.mjs';
import { seed } from './sample-data.mjs';
import { MIGRATIONS } from './migrations.js';

// The files are gzipped to save data. Some servers unpack them on the way, so look before unpacking.
async function load(name) {
  const res = await fetch(new URL('./pglite/' + name, import.meta.url));
  if (!res.ok) throw new Error('The preview could not be loaded. Check the internet and refresh the page.');
  const raw = new Uint8Array(await res.arrayBuffer());
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw;
  return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
const start = async () => {
  const [wasm, initdb, data] = await Promise.all(['pglite.wasm.bin', 'initdb.wasm.bin', 'pglite.data.bin'].map(load));
  const [pgliteWasmModule, initdbWasmModule] = await Promise.all([WebAssembly.compile(wasm), WebAssembly.compile(initdb)]);
  const pg = await PGlite.create({ pgliteWasmModule, initdbWasmModule, fsBundle: new Blob([data]) });
  await prepare(pg, MIGRATIONS);
  await seed(pg);
  return pg;
};
const ready = start();
ready.catch(() => {});
globalThis.PIKADON_PREVIEW = {
  call: async (body) => { const pg = await ready; return body.op === 'users' ? demoUsers(pg) : runAs(pg, body.user, body); },
};
