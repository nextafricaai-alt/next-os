// A small organisation shared by the later test files: two centres, staff, and one enrolled child.
import { openDb, runAs } from '../local-db.mjs';

export async function world() {
  const { pg } = await openDb();
  const u = {}, m = {};
  const one = async (sql, p) => (await pg.query(sql, p)).rows[0];
  const w = {
    pg, u, m, one,
    rpc: (who, name, args = {}) => runAs(pg, who && u[who], { op: 'rpc', name, args }),
    select: (who, table, filters) => runAs(pg, who && u[who], { op: 'select', table, filters }),
    insert: (who, table, row) => runAs(pg, u[who], { op: 'insert', table, row }),
    update: (who, table, id, row) => runAs(pg, u[who], { op: 'update', table, id, row }),
    user: async (key, email = key + '@x.test') => { u[key] = (await one(`insert into auth.users(email,email_confirmed_at) values ($1,now()) returning id`, [email])).id; },
  };
  w.org = (await one(`insert into organisations(name) values ('Pikadon') returning id`)).id;
  const org2 = (await one(`insert into organisations(name) values ('Other') returning id`)).id;
  const centre = async (o, code) => (await one(`insert into centres(org_id,name,code) values ($1,$2,$2) returning id`, [o, code])).id;
  w.A = await centre(w.org, 'AAA'); w.B = await centre(w.org, 'BBB'); w.C = await centre(org2, 'CCC');
  for (const [k, o, c, role] of [['owner', w.org, null, 'owner'], ['mgr', w.org, w.A, 'manager'], ['mgr2', w.org, w.A, 'manager'], ['s1', w.org, w.A, 'staff'],
    ['s2', w.org, w.A, 'staff'], ['mgrB', w.org, w.B, 'manager'], ['sB', w.org, w.B, 'staff'], ['owner2', org2, null, 'owner']]) {
    await w.user(k);
    m[k] = (await one(`insert into members(org_id,centre_id,user_id,full_name,email,role) values ($1,$2,$3,$4,$5,$6) returning id`, [o, c, u[k], k, k + '@x.test', role])).id;
  }
  w.room = (await w.insert('mgr', 'rooms', { centre_id: w.A, name: 'R', capacity: 10, children_per_staff: 5 })).id;
  w.day = (await one(`select private.centre_day($1)::text d`, [w.A])).d;
  w.plus = (n, from = w.day) => new Date(Date.parse(from + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
  w.child = async (first, extra = {}, contact = {}) => {
    const c = await w.insert('mgr', 'children', { centre_id: w.A, room_id: w.room, first_name: first, last_name: 'T', date_of_birth: '2024-01-01', start_date: '2026-01-01', allergy_status: 'none', attend_days: [1, 2, 3, 4, 5, 6, 7], ...extra });
    const k = await w.insert('mgr', 'child_contacts', { child_id: c.id, full_name: 'Mum ' + first, relationship: 'Mother', phone: '0700000001', is_guardian: true, is_emergency: true, collection: 'allowed', ...contact });
    return { ...(await w.update('mgr', 'children', c.id, { status: 'enrolled' })), contact: k };
  };
  w.file = (who, req) => runAs(pg, who && u[who], { op: 'file', ...req });
  // A finished visit on any day, as if signed in and out then.
  w.visit = async (child, day, from, to) => (await one(`insert into attendance(centre_id,child_id,day,signed_in_at,signed_in_by,brought_by,signed_out_at,signed_out_by,collected_by_name)
    values ($1,$2,$3::text::date,($3::text||' '||$4::text)::timestamp at time zone 'Africa/Kampala',$6,'Mum',($3::text||' '||$5::text)::timestamp at time zone 'Africa/Kampala',$6,'Mum') returning id`, [w.A, child.id, day, from, to, m.s1])).id;
  return w;
}
