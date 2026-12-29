// Runs the real Pikadon SQL in a local Postgres. Used by the tests, the local demo and the browser preview.
// The few pieces of Supabase the SQL relies on, including its open default grants.
const SUPABASE_STUB = `
  create role anon nologin; create role authenticated nologin;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
  create schema auth; grant usage on schema auth to anon, authenticated;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
`;

const STORAGE_STUB = `
  create schema if not exists storage; grant usage on schema storage to anon, authenticated;
  create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, data text, unique (bucket_id, name));
  alter table storage.objects enable row level security; grant all on storage.objects to anon, authenticated;
`;

export async function prepare(pg, migrations) {
  const ready = (await pg.query(`select to_regclass('public.children') is not null as ok`)).rows[0].ok;
  if (!ready) await pg.exec(SUPABASE_STUB);
  await pg.exec(STORAGE_STUB);
  // Remember what has run, so an existing demo picks up new files and keeps its data.
  await pg.exec('create table if not exists auth.applied (file text primary key)');
  if (ready) await pg.exec("insert into auth.applied select '001_phase1.sql' on conflict do nothing");
  const done = new Set((await pg.query('select file from auth.applied')).rows.map((r) => r.file));
  for (const [file, sql] of migrations.filter(([f]) => !done.has(f))) {
    await pg.exec(sql);
    await pg.query('insert into auth.applied values ($1)', [file]);
  }
  return { pg, fresh: !ready };
}

const id = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('Bad name: ' + s);
  return '"' + s + '"';
};
const OPS = { eq: '=', gte: '>=', lte: '<=' };

// Runs one request as a signed-in user, with the same access rules Supabase applies.
export function runAs(pg, userId, req) {
  return pg.transaction(async (tx) => {
    const argTypes = req.op === 'rpc' ? (await tx.query(
      `select unnest(proargnames[1:pronargs]) as name, format_type(unnest(proargtypes::oid[]), null) as type, proretset
         from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [req.name])).rows : null;
    const setRet = argTypes && (await tx.query(
      `select proretset, typtype from pg_proc p join pg_type t on t.oid = p.prorettype
        where proname = $1 and pronamespace = 'public'::regnamespace`, [req.name])).rows[0];
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId || '']);
    await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);

    if (req.op === 'rpc') {
      if (!setRet) throw new Error('No such action: ' + req.name);
      const args = req.args || {};
      const parts = Object.keys(args).filter((k) => args[k] !== undefined).map((k) => {
        const a = argTypes.find((x) => x.name === k);
        if (!a) throw new Error(`Unknown argument ${k}`);
        if (a.type === 'jsonb') return `${id(k)} => ($1::jsonb->'${k}')`;
        if (a.type.endsWith('[]')) return `${id(k)} => (select array_agg(v)::${a.type} from jsonb_array_elements_text($1::jsonb->'${k}') v)`;
        return `${id(k)} => ($1::jsonb->>'${k}')::${a.type}`;
      });
      const call = `public.${id(req.name)}(${parts.join(', ')})`;
      const p = parts.length ? [JSON.stringify(args)] : [];
      if (setRet.proretset) return (await tx.query(`select coalesce(jsonb_agg(to_jsonb(t)), '[]') as v from ${call} t`, p)).rows[0].v;
      return (await tx.query(`select to_jsonb(${call}) as v`, p)).rows[0].v;
    }

    if (req.op === 'file') {                               // stands in for Supabase Storage, under its real policies
      const at = ['photos', req.name];
      if (req.data) return (await tx.query('insert into storage.objects (bucket_id, name, data) values ($1, $2, $3) returning name', [...at, req.data])).rows[0].name;
      if (req.remove) return (await tx.query('delete from storage.objects where bucket_id = $1 and name = $2 returning name', at)).rows.length;
      return (await tx.query('select data from storage.objects where bucket_id = $1 and name = $2', at)).rows[0]?.data || null;
    }
    const table = 'public.' + id(req.table);
    if (req.op === 'select') {
      const params = [];
      const where = (req.filters || []).map(([col, op, val]) => {
        if (op === 'is_null') return `${id(col)} is null`;
        params.push(val);
        return op === 'in' ? `${id(col)}::text = any($${params.length}::text[])` : `${id(col)} ${OPS[op]} $${params.length}`;
      });
      const sql = `select * from ${table} ${where.length ? 'where ' + where.join(' and ') : ''}
        ${req.order ? `order by ${id(req.order)} ${req.desc ? 'desc' : 'asc'}` : ''} ${req.limit ? 'limit ' + Number(req.limit) : ''}`;
      return (await tx.query(`select coalesce(jsonb_agg(to_jsonb(t)), '[]') as v from (${sql}) t`, params)).rows[0].v;
    }
    const cols = Object.keys(req.row || {}).map(id).join(', ');
    let sql;
    if (req.op === 'insert') sql = `insert into ${table} (${cols}) select ${cols} from jsonb_populate_record(null::${table}, $1::jsonb) returning *`;
    else if (req.op === 'update') sql = `update ${table} set (${cols}) = (select ${cols} from jsonb_populate_record(null::${table}, $1::jsonb)) where id = $2 returning *`;
    else if (req.op === 'delete') sql = `delete from ${table} where id = $1 returning *`;
    else throw new Error('Unknown request');
    const params = req.op === 'delete' ? [req.id] : req.op === 'update' ? [JSON.stringify(req.row), req.id] : [JSON.stringify(req.row)];
    // "returning" cannot be wrapped in a subquery, so read rows back as JSON text.
    const rows = (await tx.query(sql.replace('returning *', `returning to_jsonb(${id(req.table)}) as v`), params)).rows;
    if (!rows.length) throw new Error('Nothing was changed. You may not have permission.');
    return rows[0].v;
  });
}

// The sign-in list for the demo and the preview.
export const demoUsers = async (pg) => (await pg.query(`select m.user_id as id, m.full_name, initcap(m.role) as role, c.name as centre from members m left join centres c on c.id = m.centre_id
           where m.user_id is not null and m.active order by array_position(array['owner','manager','staff'], m.role), m.full_name`)).rows.concat((await pg.query(`select distinct on (u.id) u.id, k.full_name, 'Parent' as role, c.first_name as centre
           from child_contacts k join auth.users u on lower(u.email) = lower(k.email) join children c on c.id = k.child_id where k.app_access`)).rows);
