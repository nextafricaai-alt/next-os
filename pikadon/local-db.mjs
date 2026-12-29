// A real Postgres (PGlite) holding the real Pikadon SQL, for tests and the local demo.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { prepare } from './engine.mjs';

const SQL_DIR = new URL('./supabase/', import.meta.url);
export const migrations = () => readdirSync(SQL_DIR).filter((f) => /^\d+.*\.sql$/.test(f)).sort()
  .map((f) => [f, readFileSync(new URL(f, SQL_DIR), 'utf8')]);

export const openDb = async (dir) => prepare(await PGlite.create(dir), migrations());
export { runAs } from './engine.mjs';
