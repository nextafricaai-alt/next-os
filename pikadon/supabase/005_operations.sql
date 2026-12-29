-- Pikadon, Phase 4: staff and operations. Run once, after 004_parents.sql.

begin;

-- ── Staff: rota, hours worked, leave ─────────────────────────────────────

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  member_id uuid not null references public.members(id),
  room_id uuid references public.rooms(id),
  day date not null,
  starts_at time not null,
  ends_at time not null,
  on_call boolean not null default false,
  published_at timestamptz,
  confirmed_at timestamptz,
  created_by uuid not null references public.members(id),
  check (ends_at > starts_at)
);
create index shifts_week_idx on public.shifts (centre_id, day);
create index shifts_member_idx on public.shifts (member_id, day);

create table public.time_entries (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  member_id uuid not null references public.members(id),
  room_id uuid references public.rooms(id),
  day date not null,
  clock_in timestamptz not null,
  clock_out timestamptz,
  corrected_by uuid references public.members(id),
  correction_reason text,
  check (clock_out is null or clock_out >= clock_in)
);
create index time_entries_idx on public.time_entries (centre_id, day);
create unique index time_entries_one_open on public.time_entries (member_id) where clock_out is null;

create table public.timesheet_locks (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  week date not null check (extract(isodow from week) = 1),
  locked_by uuid not null references public.members(id),
  locked_at timestamptz not null default now(),
  unique (centre_id, week)
);

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  member_id uuid not null references public.members(id),
  kind text not null check (kind in ('annual', 'sick', 'unpaid', 'other')),
  from_day date not null,
  to_day date not null,
  note text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  requested_by uuid not null references public.members(id),
  requested_at timestamptz not null default now(),
  decided_by uuid references public.members(id),
  decided_at timestamptz,
  decision_note text,
  check (to_day >= from_day)
);
create index leave_idx on public.leave_requests (centre_id, from_day);

-- ── Kitchen ──────────────────────────────────────────────────────────────

alter table public.centres add column menu_start date not null default '2026-01-05';   -- the Monday week 1 began
grant update (menu_start) on public.centres to authenticated;
create table public.menu_items (                          -- a four-week cycle
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  week int not null check (week between 1 and 4),
  weekday int not null check (weekday between 1 and 7),
  meal text not null check (meal in ('breakfast', 'morning_snack', 'lunch', 'afternoon_snack')),
  dish text not null check (btrim(dish) <> ''),
  contains text,
  unique (centre_id, week, weekday, meal)
);
create table public.kitchen_checks (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  day date not null,
  kind text not null check (kind in ('allergy', 'fridge', 'freezer', 'food_temp', 'water', 'delivery')),
  reading text,
  ok boolean not null,
  note text,
  done_by uuid not null references public.members(id),
  done_at timestamptz not null default now(),
  check (ok or btrim(coalesce(note, '')) <> '')
);
create index kitchen_checks_idx on public.kitchen_checks (centre_id, day);

-- ── Stock and spending ───────────────────────────────────────────────────

create table public.stock_items (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  name text not null check (btrim(name) <> ''),
  unit text not null default 'pieces' check (btrim(unit) <> ''),
  minimum numeric(12, 2) not null default 0 check (minimum >= 0),
  quantity numeric(12, 2) not null default 0 check (quantity >= 0),
  supplier text,
  active boolean not null default true,
  unique (centre_id, name)
);
create table public.stock_moves (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  item_id uuid not null references public.stock_items(id),
  kind text not null check (kind in ('in', 'out', 'count')),
  quantity numeric(12, 2) not null check (quantity >= 0),
  after numeric(12, 2) not null,
  note text,
  moved_by uuid not null references public.members(id),
  moved_at timestamptz not null default now()
);
create index stock_moves_idx on public.stock_moves (centre_id, moved_at desc);
create table public.expenses (                            -- asked for, approved by an owner, then paid with a receipt
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  category text not null check (category in ('salaries', 'food', 'rent', 'materials', 'cleaning', 'maintenance', 'marketing', 'admin')),
  description text not null check (btrim(description) <> ''),
  estimate bigint not null check (estimate > 0),
  requested_by uuid not null references public.members(id),
  requested_at timestamptz not null default now(),
  status text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'paid')),
  decided_by uuid references public.members(id),
  decided_at timestamptz,
  decision_note text,
  amount bigint check (amount > 0),
  paid_on date,
  receipt text,
  recorded_by uuid references public.members(id),
  check (status <> 'paid' or (amount is not null and paid_on is not null and btrim(coalesce(receipt, '')) <> ''))
);
create index expenses_idx on public.expenses (centre_id, status);

-- ── Cleaning, repairs, drills ────────────────────────────────────────────

create table public.cleaning_tasks (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  title text not null check (btrim(title) <> ''),
  every text not null check (every in ('day', 'week', 'month')),
  times int not null default 1 check (times between 1 and 10),
  active boolean not null default true,
  unique (centre_id, title)
);
create table public.cleaning_done (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  task_id uuid not null references public.cleaning_tasks(id),
  period date not null,                                   -- the day, the Monday, or the 1st
  done_by uuid not null references public.members(id),
  done_at timestamptz not null default now()
);
create index cleaning_done_idx on public.cleaning_done (centre_id, period);
create table public.repairs (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  issue text not null check (btrim(issue) <> ''),
  location text not null check (btrim(location) <> ''),
  made_safe text not null check (btrim(made_safe) <> ''), -- anything a child can reach is removed or blocked off first
  reported_by uuid not null references public.members(id),
  reported_at timestamptz not null default now(),
  fixed_at timestamptz,
  fixed_by uuid references public.members(id),
  fix_note text
);
create index repairs_idx on public.repairs (centre_id, reported_at desc);
create table public.drills (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  kind text not null check (kind in ('fire', 'lockdown', 'missing_child')),
  day date not null,
  minutes numeric(5, 1) not null check (minutes > 0),
  everyone_counted boolean not null,
  issues text,
  led_by uuid not null references public.members(id),
  recorded_at timestamptz not null default now(),
  check (everyone_counted or btrim(coalesce(issues, '')) <> '')
);
create index drills_idx on public.drills (centre_id, day desc);

do $$
declare t text;
begin
  foreach t in array array['shifts', 'time_entries', 'timesheet_locks', 'leave_requests', 'menu_items', 'kitchen_checks', 'stock_items', 'stock_moves',
                           'expenses', 'cleaning_tasks', 'cleaning_done', 'repairs', 'drills'] loop
    if t not in ('stock_moves', 'cleaning_done', 'kitchen_checks', 'drills') then   -- those are never changed, so they are their own record
      execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', t || '_audit', t);
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array array['timesheet_locks', 'menu_items', 'kitchen_checks', 'stock_items', 'stock_moves', 'cleaning_tasks', 'cleaning_done', 'repairs', 'drills'] loop
    execute format('create policy read on public.%I for select to authenticated using (private.sees(centre_id))', t);
  end loop;
  foreach t in array array['stock_items', 'cleaning_tasks'] loop
    execute format('create policy add on public.%I for insert to authenticated with check (private.manages(centre_id))', t);
    execute format('create policy edit on public.%I for update to authenticated using (private.manages(centre_id)) with check (private.manages(centre_id))', t);
  end loop;
end $$;
grant insert (centre_id, name, unit, minimum, supplier), update (name, unit, minimum, supplier, active) on public.stock_items to authenticated;
grant insert (centre_id, title, every, times), update (title, every, times, active) on public.cleaning_tasks to authenticated;
create policy read on public.shifts for select to authenticated using (private.manages(centre_id) or (private.sees(centre_id) and published_at is not null));
create policy read on public.time_entries for select to authenticated using (private.manages(centre_id) or (private.sees(centre_id) and member_id = (private.me()).id));
create policy read on public.leave_requests for select to authenticated using (private.manages(centre_id) or (private.sees(centre_id) and member_id = (private.me()).id));
create policy read on public.expenses for select to authenticated using (private.manages(centre_id));

-- ── Rota ─────────────────────────────────────────────────────────────────

create function private.works_at(p_member uuid, p_centre uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m join public.centres c on c.org_id = m.org_id
    where m.id = p_member and m.active and c.id = p_centre and (m.centre_id is null or m.centre_id = c.id))
$$;

create function private.check_shift() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_from date := new.day;
  v_to date := new.day;
  v_hours numeric;
begin
  select full_name into v_name from public.members where id = new.member_id;
  if not private.works_at(new.member_id, new.centre_id) then raise exception '% does not work at this centre.', v_name; end if;
  if new.room_id is not null and not exists (select 1 from public.rooms where id = new.room_id and centre_id = new.centre_id) then raise exception 'That room belongs to another centre.'; end if;
  if exists (select 1 from public.leave_requests l where l.member_id = new.member_id and l.status = 'approved' and new.day between l.from_day and l.to_day) then
    raise exception '% is on leave on %.', v_name, to_char(new.day, 'FMDD Mon');
  end if;
  if exists (select 1 from public.shifts s where s.member_id = new.member_id and s.day = new.day and s.id <> new.id and s.starts_at < new.ends_at and s.ends_at > new.starts_at) then
    raise exception '% already has a shift at that time on %.', v_name, to_char(new.day, 'FMDD Mon');
  end if;
  if not new.on_call then
    while exists (select 1 from public.shifts where member_id = new.member_id and day = v_from - 1 and not on_call and id <> new.id) loop v_from := v_from - 1; end loop;
    while exists (select 1 from public.shifts where member_id = new.member_id and day = v_to + 1 and not on_call and id <> new.id) loop v_to := v_to + 1; end loop;
    if v_to - v_from + 1 > 5 then raise exception '% would work more than 5 days in a row.', v_name; end if;
    select max(h) into v_hours from (
      select (select coalesce(sum(extract(epoch from s.ends_at - s.starts_at)), 0) / 3600 from public.shifts s
              where s.member_id = new.member_id and not s.on_call and s.id <> new.id and s.day between new.day - g and new.day - g + 6) as h
      from generate_series(0, 6) g) t;
    if v_hours + extract(epoch from new.ends_at - new.starts_at) / 3600 > 48 then raise exception '% would work more than 48 hours in 7 days.', v_name; end if;
  end if;
  return new;
end $$;
create trigger shifts_check before insert or update of member_id, room_id, day, starts_at, ends_at, on_call on public.shifts
  for each row execute function private.check_shift();

create function public.save_shift(p_centre uuid, p_member uuid, p_day date, p_starts time, p_ends time, p_room uuid default null,
                                  p_on_call boolean default false, p_id uuid default null) returns public.shifts
language plpgsql security definer set search_path = '' as $$
declare
  o public.shifts;
  r public.shifts;
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can change the rota.'; end if;
  if p_day < private.centre_day(p_centre) then raise exception 'The rota cannot be changed after the day. Correct the hours worked instead.'; end if;
  if p_ends <= p_starts then raise exception 'The end time must be after the start time.'; end if;
  if p_id is null then
    insert into public.shifts (centre_id, member_id, day, starts_at, ends_at, room_id, on_call, created_by)
    values (p_centre, p_member, p_day, p_starts, p_ends, p_room, coalesce(p_on_call, false), (private.me()).id) returning * into r;
  else
    select * into o from public.shifts where id = p_id and centre_id = p_centre;
    if o.id is null then raise exception 'Shift not found.'; end if;
    if o.day < private.centre_day(p_centre) then raise exception 'The rota cannot be changed after the day. Correct the hours worked instead.'; end if;
    -- A changed shift must be published and confirmed again.
    update public.shifts set member_id = p_member, day = p_day, starts_at = p_starts, ends_at = p_ends, room_id = p_room, on_call = coalesce(p_on_call, false),
      published_at = null, confirmed_at = null where id = p_id returning * into r;
  end if;
  return r;
end $$;
create function public.delete_shift(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.shifts where id = p_id and private.manages(centre_id) and day >= private.centre_day(centre_id);
  if not found then raise exception 'Only a manager can remove a shift, and not after the day.'; end if;
end $$;
-- Copies a week, skipping anyone who is on leave, has left, or would break the working-time limits.
create function public.copy_week(p_centre uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts;
  n int := 0;
  v_skipped text[] := '{}';
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can change the rota.'; end if;
  if extract(isodow from p_from) <> 1 or extract(isodow from p_to) <> 1 or p_to <= p_from then raise exception 'Choose a later week.'; end if;
  if exists (select 1 from public.shifts where centre_id = p_centre and day between p_to and p_to + 6) then raise exception 'That week already has shifts.'; end if;
  for s in select * from public.shifts where centre_id = p_centre and day between p_from and p_from + 6 order by day, starts_at loop
    begin
      perform public.save_shift(p_centre, s.member_id, s.day + (p_to - p_from), s.starts_at, s.ends_at, s.room_id, s.on_call);
      n := n + 1;
    exception when raise_exception then v_skipped := v_skipped || sqlerrm;
    end;
  end loop;
  return jsonb_build_object('copied', n, 'skipped', to_jsonb(v_skipped));
end $$;
create function public.publish_rota(p_centre uuid, p_week date) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can publish the rota.'; end if;
  update public.shifts set published_at = now() where centre_id = p_centre and day between p_week and p_week + 6 and published_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'There is nothing new to publish.'; end if;
  return n;
end $$;
create function public.confirm_shifts(p_week date) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.shifts set confirmed_at = now() where member_id = (private.me()).id and day between p_week and p_week + 6 and published_at is not null and confirmed_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

-- ── Hours worked ─────────────────────────────────────────────────────────

create function private.week_of(p_day date) returns date language sql immutable set search_path = '' as $$ select p_day - (extract(isodow from p_day)::int - 1) $$;
create function private.locked(p_centre uuid, p_day date) returns boolean
language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.timesheet_locks where centre_id = p_centre and week = private.week_of(p_day)) $$;

create function public.clock_in(p_centre uuid, p_room uuid default null) returns public.time_entries
language plpgsql security definer set search_path = '' as $$
declare r public.time_entries;
begin
  if not private.sees(p_centre) then raise exception 'You do not work at this centre.'; end if;
  if p_room is not null and not exists (select 1 from public.rooms where id = p_room and centre_id = p_centre and active) then raise exception 'Choose a room at this centre.'; end if;
  if exists (select 1 from public.time_entries where member_id = (private.me()).id and clock_out is null) then raise exception 'You are already clocked in.'; end if;
  if private.locked(p_centre, private.centre_day(p_centre)) then raise exception 'This week''s hours are already locked. Ask an owner to unlock them.'; end if;
  insert into public.time_entries (centre_id, member_id, room_id, day, clock_in) values (p_centre, (private.me()).id, p_room, private.centre_day(p_centre), now()) returning * into r;
  return r;
end $$;
create function public.clock_out() returns public.time_entries
language plpgsql security definer set search_path = '' as $$
declare r public.time_entries;
begin
  select * into r from public.time_entries where member_id = (private.me()).id and clock_out is null;
  if r.id is null then raise exception 'You are not clocked in.'; end if;
  if r.day <> private.centre_day(r.centre_id) then raise exception 'You did not clock out on %. Ask a manager to correct it.', to_char(r.day, 'FMDD Mon'); end if;
  update public.time_entries set clock_out = now() where id = r.id returning * into r;
  return r;
end $$;
create function public.move_room(p_room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.time_entries t set room_id = p_room where member_id = (private.me()).id and clock_out is null
    and (p_room is null or exists (select 1 from public.rooms r where r.id = p_room and r.centre_id = t.centre_id and r.active));
  if not found then raise exception 'Clock in first, and choose a room at this centre.'; end if;
end $$;
create function public.staff_now(p_centre uuid) returns table (member_id uuid, room_id uuid, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.member_id, t.room_id, t.clock_in from public.time_entries t
  where t.centre_id = p_centre and t.clock_out is null and t.day = private.centre_day(p_centre) and private.sees(p_centre)
$$;
-- Adds (no p_id) or corrects an entry. Nobody corrects their own hours except an owner.
create function public.correct_time(p_centre uuid, p_member uuid, p_in timestamptz, p_out timestamptz, p_reason text, p_id uuid default null) returns public.time_entries
language plpgsql security definer set search_path = '' as $$
declare
  o public.time_entries;
  r public.time_entries;
  v_day date := private.centre_day(p_centre, p_in);
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can correct hours.'; end if;
  if p_id is not null then
    select * into o from public.time_entries where id = p_id and centre_id = p_centre;
    if o.id is null or o.member_id <> p_member then raise exception 'Entry not found.'; end if;
    if private.locked(p_centre, o.day) then raise exception 'That week is locked.'; end if;
  elsif not private.works_at(p_member, p_centre) then raise exception 'This person does not work at this centre.';
  end if;
  if p_member = (private.me()).id and (private.me()).role <> 'owner' then raise exception 'Someone else must correct your hours.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason.'; end if;
  if p_in is null or p_out is null or p_out <= p_in or p_out > now() then raise exception 'Check the times.'; end if;
  if private.centre_day(p_centre, p_out) <> v_day then raise exception 'Both times must be on the same day.'; end if;
  if private.locked(p_centre, v_day) then raise exception 'That week is locked.'; end if;
  if exists (select 1 from public.time_entries t where t.member_id = p_member and t.id is distinct from p_id and t.clock_in < p_out and coalesce(t.clock_out, now()) > p_in) then
    raise exception 'These hours overlap another entry.';
  end if;
  if p_id is null then
    insert into public.time_entries (centre_id, member_id, day, clock_in, clock_out, corrected_by, correction_reason)
    values (p_centre, p_member, v_day, p_in, p_out, (private.me()).id, btrim(p_reason)) returning * into r;
  else
    update public.time_entries set day = v_day, clock_in = p_in, clock_out = p_out, corrected_by = (private.me()).id, correction_reason = btrim(p_reason) where id = p_id returning * into r;
  end if;
  return r;
end $$;
create function public.lock_week(p_centre uuid, p_week date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can lock hours.'; end if;
  if extract(isodow from p_week) <> 1 then raise exception 'Choose a Monday.'; end if;
  if p_week + 6 > private.centre_day(p_centre) then raise exception 'Lock the week on Sunday evening or later.'; end if;
  if exists (select 1 from public.time_entries where centre_id = p_centre and day between p_week and p_week + 6 and clock_out is null) then
    raise exception 'Someone did not clock out that week. Correct it first.';
  end if;
  if private.locked(p_centre, p_week) then raise exception 'Already locked.'; end if;
  insert into public.timesheet_locks (centre_id, week, locked_by) values (p_centre, p_week, (private.me()).id);
end $$;
create function public.unlock_week(p_centre uuid, p_week date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.manages(p_centre) or (private.me()).role <> 'owner' then raise exception 'Only an owner can unlock hours.'; end if;
  delete from public.timesheet_locks where centre_id = p_centre and week = p_week;
end $$;

-- ── Leave ────────────────────────────────────────────────────────────────

create function private.leave_flags(l public.leave_requests) returns text[]
language sql stable security definer set search_path = '' as $$
  with team as (select count(*) as n from public.members m where m.active and m.role = 'staff' and m.centre_id = l.centre_id),
  away as (select coalesce(max(c), 0) as n from (select count(distinct o.member_id) as c from generate_series(l.from_day, l.to_day, interval '1 day') g
      join public.leave_requests o on o.centre_id = l.centre_id and o.status = 'approved' and o.member_id <> l.member_id and g::date between o.from_day and o.to_day group by g) x)
  select array_remove(array[
    case when l.kind = 'annual' and l.from_day - private.centre_day(l.centre_id, l.requested_at) < 14 then 'Less than 14 days'' notice' end,
    case when (away.n + 1) > team.n * 0.2 then 'More than 20% of staff would be away' end], null) from team, away
$$;
create function public.leave_flags(p_id uuid) returns text[]
language sql stable security definer set search_path = '' as $$ select private.leave_flags(l) from public.leave_requests l where l.id = p_id and private.manages(l.centre_id) $$;

create function public.request_leave(p_centre uuid, p_kind text, p_from date, p_to date, p_note text default null, p_member uuid default null) returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := coalesce(p_member, (private.me()).id);
  r public.leave_requests;
begin
  if not private.sees(p_centre) then raise exception 'You do not work at this centre.'; end if;
  if v_member <> (private.me()).id and not private.manages(p_centre) then raise exception 'You can only ask for your own leave.'; end if;
  if not private.works_at(v_member, p_centre) then raise exception 'This person does not work at this centre.'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Check the dates.'; end if;
  if exists (select 1 from public.leave_requests where member_id = v_member and status in ('pending', 'approved') and from_day <= p_to and to_day >= p_from) then
    raise exception 'There is already leave on some of those days.';
  end if;
  insert into public.leave_requests (centre_id, member_id, kind, from_day, to_day, note, requested_by)
  values (p_centre, v_member, p_kind, p_from, p_to, nullif(btrim(p_note), ''), (private.me()).id) returning * into r;
  return r;
end $$;
create function public.decide_leave(p_id uuid, p_approve boolean, p_note text default null) returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  r public.leave_requests;
  v_flags text[];
begin
  select * into r from public.leave_requests where id = p_id for update;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can decide leave.'; end if;
  if r.status <> 'pending' then raise exception 'This is already decided.'; end if;
  if r.member_id = (private.me()).id and (private.me()).role <> 'owner' then raise exception 'Someone else must decide your leave.'; end if;
  v_flags := private.leave_flags(r);
  if p_approve and r.kind <> 'sick' and cardinality(v_flags) > 0 and btrim(coalesce(p_note, '')) = '' then
    raise exception 'Give a reason to approve anyway: %.', array_to_string(v_flags, '. ');
  end if;
  if not p_approve and btrim(coalesce(p_note, '')) = '' then raise exception 'Give a reason.'; end if;
  update public.leave_requests set status = case when p_approve then 'approved' else 'declined' end, decided_by = (private.me()).id, decided_at = now(),
    decision_note = nullif(btrim(p_note), '') where id = p_id returning * into r;
  if p_approve then   -- their shifts open up, so the gap shows in the rota
    delete from public.shifts where member_id = r.member_id and day between greatest(r.from_day, private.centre_day(r.centre_id)) and r.to_day;
  end if;
  return r;
end $$;
create function public.cancel_leave(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.leave_requests set status = 'cancelled' where id = p_id and status in ('pending', 'approved')
    and (private.manages(centre_id) or (member_id = (private.me()).id and (status = 'pending' or from_day > private.centre_day(centre_id))));
  if not found then raise exception 'This leave cannot be cancelled now. Ask a manager.'; end if;
end $$;

-- Hours and leave for the person who runs payroll. No pay rates are held here.
create function public.payroll_inputs(p_centre uuid, p_from date, p_to date)
returns table (member_id uuid, full_name text, worked numeric, rostered numeric, annual int, sick int, unpaid int, other int, open_entries int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can see this.'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Check the dates.'; end if;
  return query
  with t as (select e.member_id as m, sum(extract(epoch from e.clock_out - e.clock_in)) / 3600 as h, count(*) filter (where e.clock_out is null) as o from public.time_entries e where e.centre_id = p_centre and e.day between p_from and p_to group by 1),
  s as (select x.member_id as m, sum(extract(epoch from x.ends_at - x.starts_at)) / 3600 as h from public.shifts x where x.centre_id = p_centre and not x.on_call and x.day between p_from and p_to group by 1),
  l as (select r.member_id as m, r.kind as k, sum(least(r.to_day, p_to) - greatest(r.from_day, p_from) + 1) as d from public.leave_requests r where r.centre_id = p_centre and r.status = 'approved' and r.from_day <= p_to and r.to_day >= p_from group by 1, 2)
  select p.id, p.full_name, round(coalesce(t.h, 0), 2), round(coalesce(s.h, 0), 2),
    coalesce((select d from l where l.m = p.id and k = 'annual'), 0)::int, coalesce((select d from l where l.m = p.id and k = 'sick'), 0)::int,
    coalesce((select d from l where l.m = p.id and k = 'unpaid'), 0)::int, coalesce((select d from l where l.m = p.id and k = 'other'), 0)::int, coalesce(t.o, 0)::int
  from public.members p left join t on t.m = p.id left join s on s.m = p.id
  where t.m is not null or s.m is not null or exists (select 1 from l where l.m = p.id) or (p.centre_id = p_centre and p.active) order by p.full_name;
end $$;

-- ── Kitchen, stock, spending, cleaning, repairs, drills ──────────────────

create function public.set_menu(p_centre uuid, p_week int, p_weekday int, p_meal text, p_dish text, p_contains text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can change the menu.'; end if;
  if btrim(coalesce(p_dish, '')) = '' then
    delete from public.menu_items where centre_id = p_centre and week = p_week and weekday = p_weekday and meal = p_meal;
  else
    insert into public.menu_items (centre_id, week, weekday, meal, dish, contains) values (p_centre, p_week, p_weekday, p_meal, btrim(p_dish), nullif(btrim(p_contains), ''))
    on conflict (centre_id, week, weekday, meal) do update set dish = excluded.dish, contains = excluded.contains;
  end if;
end $$;
create function public.record_kitchen_check(p_centre uuid, p_kind text, p_ok boolean, p_reading text default null, p_note text default null) returns public.kitchen_checks
language plpgsql security definer set search_path = '' as $$
declare r public.kitchen_checks;
begin
  if not private.sees(p_centre) then raise exception 'You do not work at this centre.'; end if;
  if p_ok is null then raise exception 'Say if it is all right.'; end if;
  if p_kind in ('fridge', 'freezer', 'food_temp') and btrim(coalesce(p_reading, '')) = '' then raise exception 'Enter the temperature.'; end if;
  if not p_ok and btrim(coalesce(p_note, '')) = '' then raise exception 'Write what was wrong and what you did.'; end if;
  insert into public.kitchen_checks (centre_id, day, kind, reading, ok, note, done_by) values (p_centre, private.centre_day(p_centre), p_kind, nullif(btrim(p_reading), ''), p_ok, nullif(btrim(p_note), ''), (private.me()).id) returning * into r;
  return r;
end $$;

create function public.move_stock(p_item uuid, p_kind text, p_quantity numeric, p_note text default null) returns public.stock_items
language plpgsql security definer set search_path = '' as $$
declare r public.stock_items;
begin
  select * into r from public.stock_items where id = p_item for update;
  if r.id is null or not private.sees(r.centre_id) then raise exception 'Item not found.'; end if;
  if p_quantity is null or p_quantity < 0 or (p_quantity = 0 and p_kind <> 'count') then raise exception 'Enter how many.'; end if;
  if p_kind = 'out' and p_quantity > r.quantity then raise exception 'Only % left on record. Do a count if that is wrong.', trim_scale(r.quantity); end if;
  update public.stock_items set quantity = case p_kind when 'in' then quantity + p_quantity when 'out' then quantity - p_quantity else p_quantity end where id = p_item returning * into r;
  insert into public.stock_moves (centre_id, item_id, kind, quantity, after, note, moved_by) values (r.centre_id, r.id, p_kind, p_quantity, r.quantity, nullif(btrim(p_note), ''), (private.me()).id);
  return r;
end $$;

create function public.request_expense(p_centre uuid, p_category text, p_description text, p_estimate bigint) returns public.expenses
language plpgsql security definer set search_path = '' as $$
declare r public.expenses;
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can ask to spend.'; end if;
  if btrim(coalesce(p_description, '')) = '' or coalesce(p_estimate, 0) <= 0 then raise exception 'Say what it is for and how much.'; end if;
  insert into public.expenses (centre_id, category, description, estimate, requested_by) values (p_centre, p_category, btrim(p_description), p_estimate, (private.me()).id) returning * into r;
  return r;
end $$;
create function public.decide_expense(p_id uuid, p_approve boolean, p_note text default null) returns public.expenses
language plpgsql security definer set search_path = '' as $$
declare r public.expenses;
begin
  select * into r from public.expenses where id = p_id for update;
  if r.id is null or not private.manages(r.centre_id) or (private.me()).role <> 'owner' then raise exception 'Only an owner can approve spending.'; end if;
  if r.status <> 'requested' then raise exception 'This is already decided.'; end if;
  if not p_approve and btrim(coalesce(p_note, '')) = '' then raise exception 'Give a reason.'; end if;
  update public.expenses set status = case when p_approve then 'approved' else 'declined' end, decided_by = (private.me()).id, decided_at = now(), decision_note = nullif(btrim(p_note), '')
    where id = p_id returning * into r;
  return r;
end $$;
create function public.pay_expense(p_id uuid, p_amount bigint, p_paid_on date, p_receipt text) returns public.expenses
language plpgsql security definer set search_path = '' as $$
declare r public.expenses;
begin
  select * into r from public.expenses where id = p_id for update;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can do this.'; end if;
  if r.status <> 'approved' then raise exception 'An owner must approve this first.'; end if;
  if coalesce(p_amount, 0) <= 0 or btrim(coalesce(p_receipt, '')) = '' then raise exception 'Enter the amount and the receipt number.'; end if;
  if p_amount > r.estimate and (private.me()).role <> 'owner' then raise exception 'That is more than was approved. Ask an owner to record it.'; end if;
  if p_paid_on is null or p_paid_on > private.centre_day(r.centre_id) then raise exception 'Check the date.'; end if;
  update public.expenses set status = 'paid', amount = p_amount, paid_on = p_paid_on, receipt = btrim(p_receipt), recorded_by = (private.me()).id where id = p_id returning * into r;
  return r;
end $$;

create function private.period_start(p_every text, p_day date) returns date language sql immutable set search_path = '' as $$
  select case p_every when 'day' then p_day when 'week' then p_day - (extract(isodow from p_day)::int - 1) else date_trunc('month', p_day)::date end $$;
create function public.sign_task(p_task uuid) returns public.cleaning_done
language plpgsql security definer set search_path = '' as $$
declare
  t public.cleaning_tasks;
  v_period date;
  r public.cleaning_done;
begin
  select * into t from public.cleaning_tasks where id = p_task and active for update;
  if t.id is null or not private.sees(t.centre_id) then raise exception 'Task not found.'; end if;
  v_period := private.period_start(t.every, private.centre_day(t.centre_id));
  if (select count(*) from public.cleaning_done where task_id = t.id and period = v_period) >= t.times then raise exception 'This is already signed.'; end if;
  insert into public.cleaning_done (centre_id, task_id, period, done_by) values (t.centre_id, t.id, v_period, (private.me()).id) returning * into r;
  return r;
end $$;
create function public.add_standard_tasks(p_centre uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can do this.'; end if;
  insert into public.cleaning_tasks (centre_id, title, every, times) select p_centre, * from (values
    ('Toys sanitised', 'day', 1), ('Tables and surfaces cleaned before and after meals', 'day', 1), ('Nappy station disinfected', 'day', 1), ('Toilets and potties cleaned', 'day', 2),
    ('Floors swept and mopped', 'day', 1), ('Bins emptied and bedding checked', 'day', 1), ('Bedding and linens washed', 'week', 1), ('Toys deep-cleaned', 'week', 1),
    ('Fridge cleaned out', 'week', 1), ('Outdoor equipment inspected', 'week', 1), ('Deep clean: walls, vents, storage', 'month', 1), ('Pest check', 'month', 1),
    ('First-aid kits restocked and dates checked', 'month', 1)) v on conflict (centre_id, title) do nothing;
end $$;

create function public.report_repair(p_centre uuid, p_issue text, p_location text, p_made_safe text) returns public.repairs
language plpgsql security definer set search_path = '' as $$
declare r public.repairs;
begin
  if not private.sees(p_centre) then raise exception 'You do not work at this centre.'; end if;
  if btrim(coalesce(p_issue, '')) = '' or btrim(coalesce(p_location, '')) = '' or btrim(coalesce(p_made_safe, '')) = '' then raise exception 'Say what is broken, where, and how you kept children away from it.'; end if;
  insert into public.repairs (centre_id, issue, location, made_safe, reported_by) values (p_centre, btrim(p_issue), btrim(p_location), btrim(p_made_safe), (private.me()).id) returning * into r;
  return r;
end $$;
create function public.close_repair(p_id uuid, p_note text) returns public.repairs
language plpgsql security definer set search_path = '' as $$
declare r public.repairs;
begin
  if btrim(coalesce(p_note, '')) = '' then raise exception 'Say how it was fixed.'; end if;
  update public.repairs set fixed_at = now(), fixed_by = (private.me()).id, fix_note = btrim(p_note) where id = p_id and fixed_at is null and private.manages(centre_id) returning * into r;
  if r.id is null then raise exception 'Only a manager can close a repair.'; end if;
  return r;
end $$;
create function public.record_drill(p_centre uuid, p_kind text, p_day date, p_minutes numeric, p_everyone boolean, p_issues text default null) returns public.drills
language plpgsql security definer set search_path = '' as $$
declare r public.drills;
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can record a drill.'; end if;
  if p_day is null or p_day > private.centre_day(p_centre) or coalesce(p_minutes, 0) <= 0 then raise exception 'Check the date and the time it took.'; end if;
  if not coalesce(p_everyone, false) and btrim(coalesce(p_issues, '')) = '' then raise exception 'Write who was not counted and why.'; end if;
  insert into public.drills (centre_id, kind, day, minutes, everyone_counted, issues, led_by) values (p_centre, p_kind, p_day, p_minutes, coalesce(p_everyone, false), nullif(btrim(p_issues), ''), (private.me()).id) returning * into r;
  return r;
end $$;

revoke execute on all functions in schema public, private from public, anon;
grant execute on all functions in schema public to authenticated;

commit;
