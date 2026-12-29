-- Pikadon, Phase 6: premium services, pickup passes, headcount, rhythms, early signs and keepsakes.
-- Run once, after 006_owner.sql.

begin;

-- ── Premium services: what families can order ────────────────────────────

create table public.services (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  name text not null check (btrim(name) <> ''),
  kind text not null check (kind in ('care', 'transport', 'learning', 'food', 'celebration', 'keepsake')),
  description text not null check (btrim(description) <> ''),
  price bigint not null check (price >= 0 and price <= 1000000000),
  unit text not null check (btrim(unit) <> ''),              -- evening, trip, lesson
  places int check (places > 0),                              -- each day; empty means no limit
  notice_days int not null default 1 check (notice_days between 0 and 60),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index services_idx on public.services (centre_id) where active;

create table public.service_bookings (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  service_id uuid not null references public.services(id),
  name text not null,                                         -- name and price as they were when ordered
  price bigint not null,
  day date not null,
  note text check (length(note) <= 500),
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'declined', 'cancelled')),
  requested_by uuid references public.child_contacts(id) on delete set null,
  requested_name text not null,
  requested_at timestamptz not null default now(),
  decided_by uuid references public.members(id),
  decided_at timestamptz,
  reply text,
  charge_id uuid references public.charges(id) on delete set null
);
create index service_bookings_idx on public.service_bookings (centre_id, day);
create index service_bookings_child on public.service_bookings (child_id, day);
create unique index service_bookings_once on public.service_bookings (child_id, service_id, day) where status in ('requested', 'confirmed');

-- ── Pickup passes: a parent lets a named person collect, once, on one day ─

create table public.pickup_passes (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  issued_by uuid references public.child_contacts(id) on delete set null,
  issued_name text not null,
  person text not null check (length(btrim(person)) between 3 and 120),
  phone text not null check (btrim(phone) <> ''),
  day date not null,
  issued_at timestamptz not null default now(),
  wrong_tries int not null default 0,
  used_at timestamptz,
  used_by uuid references public.members(id),
  cancelled_at timestamptz
);
create index pickup_passes_idx on public.pickup_passes (centre_id, day);
-- Only a fingerprint of the code is kept, in a table nobody can read and the history does not copy.
create table private.pickup_codes (pass_id uuid primary key references public.pickup_passes(id) on delete cascade, code_hash text not null);

-- ── Headcount: everyone in the building, ticked off outside ──────────────

create table public.headcounts (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  kind text not null check (kind in ('fire', 'lockdown', 'missing_child')),
  drill boolean not null,
  started_by uuid not null references public.members(id),
  started_at timestamptz not null default now(),
  ended_by uuid references public.members(id),
  ended_at timestamptz,
  outcome text
);
create unique index headcounts_one_open on public.headcounts (centre_id) where ended_at is null;
create table public.headcount_people (
  id uuid primary key default gen_random_uuid(),
  headcount_id uuid not null references public.headcounts(id) on delete cascade,
  centre_id uuid not null references public.centres(id),
  child_id uuid references public.children(id),
  member_id uuid references public.members(id),
  name text not null,
  room text,
  safe_at timestamptz,
  safe_by uuid references public.members(id),
  check ((child_id is null) <> (member_id is null))
);
create index headcount_people_idx on public.headcount_people (headcount_id);

do $$
declare t text;
begin
  foreach t in array array['services', 'service_bookings', 'pickup_passes', 'headcounts', 'headcount_people'] loop
    if t <> 'headcount_people' then
      execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', t || '_audit', t);
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy read on public.%I for select to authenticated using (private.sees(centre_id))', t);
  end loop;
end $$;
alter table private.pickup_codes enable row level security;
revoke all on private.pickup_codes from public, anon, authenticated;
create policy add on public.services for insert to authenticated with check (private.manages(centre_id));
create policy edit on public.services for update to authenticated using (private.manages(centre_id)) with check (private.manages(centre_id));
grant insert (centre_id, name, kind, description, price, unit, places, notice_days),
      update (name, kind, description, price, unit, places, notice_days, active) on public.services to authenticated;

-- ── Ordering ─────────────────────────────────────────────────────────────

create function private.places_left(p_service uuid, p_day date) returns int   -- null means no limit
language sql stable security definer set search_path = '' as $$
  select s.places - (select count(*)::int from public.service_bookings b where b.service_id = s.id and b.day = p_day and b.status in ('requested', 'confirmed'))
  from public.services s where s.id = p_service
$$;

create function public.parent_services(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  k public.child_contacts := private.my_contact(p_child);
  c public.children;
begin
  select * into c from public.children where id = p_child;
  return jsonb_build_object('can_order', k.sees_fees and c.status = 'enrolled',
    'services', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'kind', s.kind, 'description', s.description, 'price', case when k.sees_fees then s.price end,
        'unit', s.unit, 'first_day', private.centre_day(s.centre_id) + s.notice_days) order by s.kind, s.price) from public.services s where s.centre_id = c.centre_id and s.active), '[]'),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'price', case when k.sees_fees then b.price end, 'day', b.day, 'status', b.status, 'note', b.note, 'reply', b.reply) order by b.day desc)
        from public.service_bookings b where b.child_id = p_child and b.day > private.centre_day(c.centre_id) - 60), '[]'));
end $$;

create function public.parent_order(p_child uuid, p_service uuid, p_day date, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  k public.child_contacts := private.my_contact(p_child);
  c public.children;
  s public.services;
  v_today date;
begin
  select * into c from public.children where id = p_child;
  if not k.sees_fees then raise exception 'Only the parent who receives the invoices can order.'; end if;
  if c.status <> 'enrolled' then raise exception 'Services are for enrolled children.'; end if;
  select * into s from public.services where id = p_service and centre_id = c.centre_id and active for update;
  if s.id is null then raise exception 'This service is not on offer now.'; end if;
  v_today := private.centre_day(c.centre_id);
  if p_day is null or p_day < v_today + s.notice_days then raise exception 'Choose % or later. This service needs notice.', to_char(v_today + s.notice_days, 'FMDD Mon'); end if;
  if p_day > v_today + 90 then raise exception 'Choose a day in the next three months.'; end if;
  if exists (select 1 from public.service_bookings where child_id = p_child and service_id = s.id and day = p_day and status in ('requested', 'confirmed')) then
    raise exception 'You have already ordered this for that day.';
  end if;
  if private.places_left(s.id, p_day) <= 0 then raise exception 'That day is full. Please choose another.'; end if;
  if (select count(*) from public.service_bookings where child_id = p_child and status = 'requested') >= 20 then raise exception 'Please wait for the centre to answer your earlier orders.'; end if;
  insert into public.service_bookings (centre_id, child_id, service_id, name, price, day, note, requested_by, requested_name)
  values (c.centre_id, p_child, s.id, s.name, s.price, p_day, nullif(btrim(p_note), ''), k.id, k.full_name);
end $$;

create function private.drop_booking_charge(p_charge uuid) returns boolean   -- false when it is already on an invoice
language plpgsql security definer set search_path = '' as $$
begin
  if p_charge is null then return true; end if;
  perform 1 from public.charges where id = p_charge and invoice_id is not null;
  if found then return false; end if;
  delete from public.charges where id = p_charge;
  return true;
end $$;

create function public.parent_cancel_order(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.service_bookings;
begin
  select * into b from public.service_bookings where id = p_id for update;
  if b.id is null then raise exception 'You do not have access to this order.'; end if;
  if not (private.my_contact(b.child_id)).sees_fees then raise exception 'Only the parent who receives the invoices can do this.'; end if;
  if b.status not in ('requested', 'confirmed') then raise exception 'This order is already closed.'; end if;
  if b.status = 'confirmed' and b.day <= private.centre_day(b.centre_id) then raise exception 'It is too late to cancel here. Please call the centre.'; end if;
  if not private.drop_booking_charge(b.charge_id) then raise exception 'This is already on an invoice. Please call the centre.'; end if;
  update public.service_bookings set status = 'cancelled' where id = p_id;
end $$;

-- Confirming puts the price on the family's next invoice. Nothing is charged before that.
create function public.decide_booking(p_id uuid, p_approve boolean, p_reply text default null) returns public.service_bookings
language plpgsql security definer set search_path = '' as $$
declare
  b public.service_bookings;
  v_charge uuid;
begin
  select * into b from public.service_bookings where id = p_id for update;
  if b.id is null or not private.manages(b.centre_id) then raise exception 'Only a manager can answer orders.'; end if;
  if b.status <> 'requested' then raise exception 'This order was already answered.'; end if;
  if not coalesce(p_approve, false) and btrim(coalesce(p_reply, '')) = '' then raise exception 'Tell the parent why.'; end if;
  if p_approve and b.day < private.centre_day(b.centre_id) then raise exception 'That day has passed. Decline it instead.'; end if;
  if p_approve and b.price > 0 then
    insert into public.charges (centre_id, child_id, day, kind, plan, description, amount, created_by)
    values (b.centre_id, b.child_id, b.day, 'extra', private.plan_on(b.child_id, b.day), b.name || ', ' || to_char(b.day, 'FMDD Mon'), b.price, (private.me()).id) returning id into v_charge;
  end if;
  update public.service_bookings set status = case when p_approve then 'confirmed' else 'declined' end, decided_by = (private.me()).id, decided_at = now(),
    reply = nullif(btrim(p_reply), ''), charge_id = v_charge where id = p_id returning * into b;
  return b;
end $$;

create function public.cancel_booking(p_id uuid, p_reason text) returns public.service_bookings
language plpgsql security definer set search_path = '' as $$
declare b public.service_bookings;
begin
  select * into b from public.service_bookings where id = p_id for update;
  if b.id is null or not private.manages(b.centre_id) then raise exception 'Only a manager can cancel an order.'; end if;
  if b.status <> 'confirmed' then raise exception 'Only a confirmed order can be cancelled.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Tell the parent why.'; end if;
  if not private.drop_booking_charge(b.charge_id) then raise exception 'This is already on an invoice. Give a discount under Money instead.'; end if;
  update public.service_bookings set status = 'cancelled', reply = btrim(p_reason), decided_by = (private.me()).id, decided_at = now() where id = p_id returning * into b;
  return b;
end $$;

-- ── Pickup passes ────────────────────────────────────────────────────────

create function private.name_blocked(p_child uuid, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.child_contacts where child_id = p_child and collection = 'blocked'
    and lower(regexp_replace(btrim(full_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_name), '\s+', ' ', 'g')))
$$;

create function public.parent_passes(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k public.child_contacts := private.my_contact(p_child);
begin
  return jsonb_build_object('can_issue', k.collection = 'allowed' and exists (select 1 from public.children c where c.id = p_child and c.status = 'enrolled' and btrim(coalesce(c.custody_note, '')) = ''),
    'passes', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'person', p.person, 'phone', p.phone, 'day', p.day, 'by', p.issued_name, 'used_at', p.used_at, 'cancelled', p.cancelled_at is not null, 'locked', p.wrong_tries >= 5) order by p.day desc, p.issued_at desc)
      from public.pickup_passes p where p.child_id = p_child and p.day >= private.centre_day(p.centre_id) - 30), '[]'));
end $$;

-- The code is shown to the parent once and never stored readable.
create function public.parent_issue_pass(p_child uuid, p_person text, p_phone text, p_day date) returns text
language plpgsql security definer set search_path = '' as $$
declare
  k public.child_contacts := private.my_contact(p_child);
  c public.children;
  v_today date;
  v_id uuid;
  v_code text := lpad((('x' || substr(encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'), 1, 12))::bit(48)::bigint % 1000000)::text, 6, '0');
begin
  select * into c from public.children where id = p_child;
  v_today := private.centre_day(c.centre_id);
  if c.status <> 'enrolled' then raise exception 'This child is not enrolled.'; end if;
  if k.collection <> 'allowed' or btrim(coalesce(c.custody_note, '')) <> '' then raise exception 'Please call the centre to arrange this pickup.'; end if;
  if p_day is null or p_day < v_today or p_day > v_today + 30 then raise exception 'Choose a day in the next 30 days.'; end if;
  if length(btrim(coalesce(p_person, ''))) < 3 or btrim(coalesce(p_phone, '')) = '' then raise exception 'Give the full name and phone number of the person.'; end if;
  if private.name_blocked(p_child, p_person) then raise exception 'Please call the centre to arrange this pickup.'; end if;
  if (select count(*) from public.pickup_passes where child_id = p_child and issued_at > now() - interval '1 day') >= 10 then raise exception 'Too many passes today. Please call the centre.'; end if;
  update public.pickup_passes set cancelled_at = now() where child_id = p_child and day = p_day and lower(person) = lower(btrim(p_person)) and used_at is null and cancelled_at is null;
  insert into public.pickup_passes (centre_id, child_id, issued_by, issued_name, person, phone, day) values (c.centre_id, p_child, k.id, k.full_name, btrim(p_person), btrim(p_phone), p_day) returning id into v_id;
  insert into private.pickup_codes values (v_id, encode(sha256(convert_to(v_id::text || v_code, 'UTF8')), 'hex'));
  return v_code;
end $$;

create function public.parent_cancel_pass(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.pickup_passes;
begin
  select * into p from public.pickup_passes where id = p_id for update;
  if p.id is null then raise exception 'You do not have access to this pass.'; end if;
  perform private.my_contact(p.child_id);
  if p.used_at is not null then raise exception 'This pass was already used.'; end if;
  update public.pickup_passes set cancelled_at = coalesce(cancelled_at, now()) where id = p_id;
end $$;

-- Returns {ok} or {ok: false, left}. A wrong code is an answer, not an error, so the try is counted.
create function public.sign_out_with_pass(p_pass uuid, p_code text, p_identity_checked boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.pickup_passes;
  k public.child_contacts;
  c public.children;
begin
  select * into p from public.pickup_passes where id = p_pass for update;
  if p.id is null or not private.sees(p.centre_id) then raise exception 'You do not have access to this pass.'; end if;
  if not coalesce(p_identity_checked, false) then raise exception 'Check the identity of the person collecting first.'; end if;
  if p.used_at is not null or p.cancelled_at is not null or p.day <> private.centre_day(p.centre_id) then raise exception 'This pass is not valid today. Do not release the child. Call the manager.'; end if;
  if p.wrong_tries >= 5 then raise exception 'Too many wrong codes. Do not release the child. Call the manager.'; end if;
  select * into c from public.children where id = p.child_id;
  select * into k from public.child_contacts where id = p.issued_by;
  if k.id is null or not k.app_access or not k.is_guardian or k.collection <> 'allowed' or btrim(coalesce(c.custody_note, '')) <> '' or private.name_blocked(p.child_id, p.person) then
    raise exception 'Something has changed since this pass was made. Do not release the child. Call the manager.';
  end if;
  if not exists (select 1 from private.pickup_codes x where x.pass_id = p.id and x.code_hash = encode(sha256(convert_to(p.id::text || regexp_replace(coalesce(p_code, ''), '\s', '', 'g'), 'UTF8')), 'hex')) then
    update public.pickup_passes set wrong_tries = wrong_tries + 1 where id = p.id returning * into p;
    return jsonb_build_object('ok', false, 'left', 5 - p.wrong_tries);
  end if;
  update public.attendance set signed_out_at = now(), signed_out_by = (private.me()).id, collected_by_name = p.person, release_confirmed_by = 'Pickup pass from ' || p.issued_name, departure_note = nullif(btrim(p_note), '')
    where child_id = p.child_id and signed_out_at is null and day = p.day;
  if not found then raise exception '% has no open sign-in for today.', c.first_name; end if;
  update public.daily_entries set ended_at = now() where child_id = p.child_id and kind = 'nap' and ended_at is null and voided_at is null;
  update public.pickup_passes set used_at = now(), used_by = (private.me()).id where id = p.id;
  return jsonb_build_object('ok', true);
end $$;

-- ── Headcount ────────────────────────────────────────────────────────────

create function public.start_headcount(p_centre uuid, p_kind text, p_drill boolean) returns public.headcounts
language plpgsql security definer set search_path = '' as $$
declare h public.headcounts;
begin
  if not private.sees(p_centre) then raise exception 'You do not have access to this centre.'; end if;
  select * into h from public.headcounts where centre_id = p_centre and ended_at is null;
  if h.id is not null then return h; end if;                  -- two people press at once: both join the same count
  insert into public.headcounts (centre_id, kind, drill, started_by) values (p_centre, p_kind, coalesce(p_drill, false), (private.me()).id)
    on conflict (centre_id) where ended_at is null do nothing returning * into h;
  if h.id is null then select * into h from public.headcounts where centre_id = p_centre and ended_at is null; return h; end if;
  insert into public.headcount_people (headcount_id, centre_id, child_id, name, room)
    select h.id, p_centre, c.id, coalesce(c.known_as, c.first_name) || ' ' || c.last_name, r.name from public.attendance a join public.children c on c.id = a.child_id left join public.rooms r on r.id = c.room_id
    where a.centre_id = p_centre and a.day = private.centre_day(p_centre) and a.signed_out_at is null;
  insert into public.headcount_people (headcount_id, centre_id, member_id, name, room)
    select h.id, p_centre, m.id, m.full_name, r.name from public.staff_now(p_centre) s join public.members m on m.id = s.member_id left join public.rooms r on r.id = s.room_id;
  return h;
end $$;

create function public.mark_safe(p_person uuid, p_safe boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.headcount_people p set safe_at = case when p_safe then coalesce(p.safe_at, now()) end, safe_by = case when p_safe then (private.me()).id end
    where p.id = p_person and private.sees(p.centre_id) and exists (select 1 from public.headcounts h where h.id = p.headcount_id and h.ended_at is null);
  if not found then raise exception 'This headcount has ended.'; end if;
end $$;

create function public.end_headcount(p_id uuid, p_outcome text default null) returns public.headcounts
language plpgsql security definer set search_path = '' as $$
declare
  h public.headcounts;
  v_missing text;
begin
  select * into h from public.headcounts where id = p_id for update;
  if h.id is null or not private.sees(h.centre_id) then raise exception 'You do not have access to this headcount.'; end if;
  if h.ended_at is not null then return h; end if;
  select string_agg(name, ', ' order by name) into v_missing from public.headcount_people where headcount_id = p_id and safe_at is null;
  if v_missing is not null and btrim(coalesce(p_outcome, '')) = '' then raise exception 'Not counted: %. Write what happened before ending.', v_missing; end if;
  update public.headcounts set ended_at = now(), ended_by = (private.me()).id,
    outcome = nullif(concat_ws(' ', case when v_missing is not null then 'Not counted: ' || v_missing || '.' end, nullif(btrim(p_outcome), '')), '') where id = p_id returning * into h;
  if h.drill then
    insert into public.drills (centre_id, kind, day, minutes, everyone_counted, issues, led_by)
    values (h.centre_id, h.kind, private.centre_day(h.centre_id), least(9999, greatest(0.1, round(extract(epoch from h.ended_at - h.started_at) / 60.0, 1))), v_missing is null, h.outcome, h.started_by);
  end if;
  return h;
end $$;

-- ── Rhythms, early signs and the keepsake ────────────────────────────────

create function private.rhythm(p_child uuid, p_days int) returns table (day date, minutes int, sleep int, naps int, meals int, appetite numeric, mood text)
language sql stable security definer set search_path = '' as $$
  select a.day, (sum(extract(epoch from coalesce(a.signed_out_at, now()) - a.signed_in_at)) / 60)::int,
    coalesce((select (sum(extract(epoch from coalesce(e.ended_at, now()) - e.at)) / 60)::int from public.daily_entries e where e.child_id = p_child and e.day = a.day and e.kind = 'nap' and e.voided_at is null), 0),
    (select count(*)::int from public.daily_entries e where e.child_id = p_child and e.day = a.day and e.kind = 'nap' and e.voided_at is null),
    (select count(*)::int from public.daily_entries e where e.child_id = p_child and e.day = a.day and e.kind = 'meal' and e.voided_at is null),
    (select round(avg(case e.details->>'ate' when 'all' then 100 when 'most' then 75 when 'some' then 50 when 'little' then 25 else 0 end), 0) from public.daily_entries e where e.child_id = p_child and e.day = a.day and e.kind = 'meal' and e.voided_at is null),
    (array_agg(a.mood order by a.signed_in_at))[1]
  from public.attendance a where a.child_id = p_child and a.day > private.centre_day(private.child_centre(p_child)) - p_days
    and (a.signed_out_at is not null or a.day = private.centre_day(a.centre_id))
  group by a.day, a.centre_id order by a.day
$$;
create function public.parent_rhythm(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.my_contact(p_child);
  return coalesce((select jsonb_agg(to_jsonb(r) - 'mood') from private.rhythm(p_child, 14) r), '[]');
end $$;
create function public.child_rhythm(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff(p_child);
  return coalesce((select jsonb_agg(to_jsonb(r)) from private.rhythm(p_child, 14) r), '[]');
end $$;

-- Compares each child in the building with their own usual, never with other children.
create function public.early_signs(p_centre uuid) returns table (child_id uuid, sign text, detail text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.centre_day(p_centre);
  c record;
  v_usual numeric;
  v_last numeric[];
  v_moods text[];
begin
  if not private.sees(p_centre) then raise exception 'You do not have access to this centre.'; end if;
  for c in select distinct a.child_id as id from public.attendance a where a.centre_id = p_centre and a.day = v_today loop
    -- Appetite: the last two days with meals, against at least four days before them.
    with m as (select r.appetite, row_number() over (order by r.day desc) as n from private.rhythm(c.id, 14) r where r.appetite is not null)
      select (select avg(m.appetite) from m where n > 2 having count(*) >= 4), (select array_agg(m.appetite order by n) from m where n <= 2) into v_usual, v_last;
    if v_usual >= 60 and cardinality(v_last) = 2 and v_last[1] <= 40 and v_last[2] <= 40 then
      child_id := c.id; sign := 'Eating less'; detail := format('Ate about %s%% on the last two days. Usually about %s%%.', round((v_last[1] + v_last[2]) / 2), round(v_usual)); return next;
    end if;
    -- Sleep: finished days only.
    with s as (select r.sleep, row_number() over (order by r.day desc) as n from private.rhythm(c.id, 14) r where r.day < v_today)
      select (select avg(s.sleep) from s where n > 2 having count(*) >= 4), (select array_agg(s.sleep::numeric order by n) from s where n <= 2) into v_usual, v_last;
    if v_usual >= 40 and cardinality(v_last) = 2 and v_last[1] <= v_usual / 2 and v_last[2] <= v_usual / 2 then
      child_id := c.id; sign := 'Sleeping less'; detail := format('Slept about %s minutes a day on the last two days. Usually about %s.', round((v_last[1] + v_last[2]) / 2), round(v_usual)); return next;
    end if;
    select array_agg(x.mood) into v_moods from (select r.mood from private.rhythm(c.id, 14) r order by r.day desc limit 3) x;
    if v_moods = array['upset', 'upset', 'upset'] then
      child_id := c.id; sign := 'Upset on arrival'; detail := 'Arrived upset three days running.'; return next;
    end if;
  end loop;
end $$;

create function public.parent_keepsake(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.my_contact(p_child);
  return jsonb_build_object(
    'since', (select min(day) from public.attendance where child_id = p_child),
    'days', (select count(distinct day) from public.attendance where child_id = p_child),
    'naps', (select count(*) from public.daily_entries where child_id = p_child and kind = 'nap' and voided_at is null),
    'meals', (select count(*) from public.daily_entries where child_id = p_child and kind = 'meal' and voided_at is null),
    'activities', (select count(*) from public.daily_entries where child_id = p_child and kind = 'activity' and voided_at is null),
    'moments', coalesce((select jsonb_agg(jsonb_build_object('day', u.day, 'text', u.moment, 'by', u.full_name) order by u.day desc) from (
        select d.day, d.moment, m.full_name from public.daily_updates d join public.members m on m.id = d.sent_by where d.child_id = p_child order by d.day desc limit 60) u), '[]'));
end $$;

-- Named one by one: a blanket grant would reopen what 006 closed.
revoke execute on all functions in schema private from public, anon;
do $$
declare f regprocedure;
begin
  for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and proname = any (array['parent_services', 'parent_order', 'parent_cancel_order', 'decide_booking', 'cancel_booking', 'parent_passes', 'parent_issue_pass',
      'parent_cancel_pass', 'sign_out_with_pass', 'start_headcount', 'mark_safe', 'end_headcount', 'parent_rhythm', 'child_rhythm', 'early_signs', 'parent_keepsake']) loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
