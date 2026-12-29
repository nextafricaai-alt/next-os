-- Pikadon, Phase 1: run the day.
-- Run once in the SQL editor of a NEW Supabase project used only by Pikadon.
-- Every rule that protects a child is enforced here, not only in the screens.

begin;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ── Tables ───────────────────────────────────────────────────────────────

create table public.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  created_at timestamptz not null default now()
);

create table public.centres (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  name text not null check (btrim(name) <> ''),
  code text not null check (code ~ '^[A-Z0-9]{2,8}$'),   -- used in incident numbers
  phone text,
  address text,
  timezone text not null default 'Africa/Kampala',
  opens_at time not null default '07:30',
  closes_at time not null default '17:30',
  absence_followup_at time not null default '09:30',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code),
  check (opens_at < closes_at)
);

create table public.members (                              -- people who work here
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  centre_id uuid references public.centres(id),            -- empty = every centre
  user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null check (btrim(full_name) <> ''),
  email text not null check (email like '%_@_%'),
  phone text,
  role text not null check (role in ('owner', 'manager', 'staff')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (role <> 'owner' or centre_id is null),
  check (role <> 'staff' or centre_id is not null)
);
create unique index members_email_key on public.members (lower(email));

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  name text not null check (btrim(name) <> ''),
  min_age_months int not null default 0 check (min_age_months >= 0),
  max_age_months int not null default 72,
  capacity int not null check (capacity > 0),
  children_per_staff int not null check (children_per_staff > 0),
  active boolean not null default true,
  unique (centre_id, name),
  check (max_age_months > min_age_months)
);

create table public.children (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  room_id uuid references public.rooms(id),
  first_name text not null check (btrim(first_name) <> ''),
  last_name text not null check (btrim(last_name) <> ''),
  known_as text,
  date_of_birth date,
  sex text check (sex in ('female', 'male')),
  home_address text,
  languages text,
  status text not null default 'enquiry' check (status in ('enquiry', 'waitlist', 'enrolled', 'left')),
  source text,
  start_date date,
  end_date date,
  left_reason text,
  attend_days int[] not null default '{1,2,3,4,5}' check (attend_days <@ '{1,2,3,4,5,6,7}'),
  allergy_status text not null default 'unknown' check (allergy_status in ('unknown', 'none', 'has')),
  medical_conditions text,
  dietary_needs text,
  clinic text,
  immunisation_seen boolean not null default false,
  photo_consent boolean not null default false,
  trip_consent boolean not null default false,
  custody_note text,
  about text,
  created_at timestamptz not null default now()
);
create index children_centre_idx on public.children (centre_id, status);

create table public.child_allergies (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.children(id),
  allergen text not null check (btrim(allergen) <> ''),
  severity text not null check (severity in ('mild', 'moderate', 'severe')),
  reaction text,
  emergency_action text,
  check (severity <> 'severe' or btrim(coalesce(emergency_action, '')) <> '')
);
create index child_allergies_child_idx on public.child_allergies (child_id);

create table public.child_contacts (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.children(id),
  full_name text not null check (btrim(full_name) <> ''),
  relationship text not null check (btrim(relationship) <> ''),
  phone text not null check (btrim(phone) <> ''),
  email text,
  is_guardian boolean not null default false,
  is_emergency boolean not null default false,
  collection text not null default 'no' check (collection in ('no', 'allowed', 'blocked')),
  id_seen boolean not null default false,
  note text,
  check (collection <> 'blocked' or not is_emergency)
);
create index child_contacts_child_idx on public.child_contacts (child_id);

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  day date not null,
  signed_in_at timestamptz not null,
  signed_in_by uuid not null references public.members(id),
  brought_by text not null,
  mood text check (mood in ('happy', 'settled', 'upset')),
  arrival_note text,
  signed_out_at timestamptz,
  signed_out_by uuid references public.members(id),
  collected_by_contact uuid references public.child_contacts(id) on delete set null,
  collected_by_name text,
  release_confirmed_by text,          -- how a guardian confirmed an unlisted person
  departure_note text,
  corrected_by uuid references public.members(id),
  corrected_at timestamptz,
  correction_reason text,
  check (signed_out_at is null or signed_out_at >= signed_in_at),
  check (signed_out_at is null or btrim(coalesce(collected_by_name, '')) <> '')
);
create index attendance_day_idx on public.attendance (centre_id, day);
create unique index attendance_one_open on public.attendance (child_id) where signed_out_at is null;

create table public.absences (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  day date not null,
  reason text not null check (reason in ('illness', 'family', 'travel', 'other', 'unreachable')),
  symptom text,
  note text,
  return_check boolean not null default false,
  return_checked_at timestamptz,
  return_checked_by uuid references public.members(id),
  recorded_by uuid not null references public.members(id),
  recorded_at timestamptz not null default now(),
  unique (child_id, day),
  check (reason <> 'illness' or btrim(coalesce(symptom, '')) <> '')
);
create index absences_day_idx on public.absences (centre_id, day);

create table public.daily_entries (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  day date not null,
  kind text not null check (kind in ('meal', 'bottle', 'nap', 'nappy', 'activity', 'health', 'character', 'note')),
  at timestamptz not null,
  ended_at timestamptz,
  details jsonb not null default '{}',
  note text,
  recorded_by uuid not null references public.members(id),
  recorded_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.members(id),
  void_reason text,
  check (ended_at is null or ended_at >= at)
);
create index daily_entries_day_idx on public.daily_entries (centre_id, day);
create index daily_entries_child_idx on public.daily_entries (child_id, day);
create unique index daily_entries_one_nap on public.daily_entries (child_id)
  where kind = 'nap' and ended_at is null and voided_at is null;

create table public.incidents (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  centre_id uuid not null references public.centres(id),
  child_id uuid references public.children(id),
  occurred_at timestamptz not null,
  type text not null check (type in ('injury', 'illness', 'behaviour', 'security', 'near_miss', 'safeguarding')),
  severity int not null check (severity between 1 and 4),
  location text not null check (btrim(location) <> ''),
  description text not null check (btrim(description) <> ''),
  action_taken text not null check (btrim(action_taken) <> ''),
  reported_by uuid not null references public.members(id),
  reported_at timestamptz not null default now(),
  parent_informed_at timestamptz,
  parent_informed_name text,
  parent_informed_by uuid references public.members(id),
  root_cause text,
  prevention text,
  closed_at timestamptz,
  closed_by uuid references public.members(id)
);
create index incidents_centre_idx on public.incidents (centre_id, occurred_at desc);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  org_id uuid,
  centre_id uuid,
  child_id uuid,
  member_id uuid,
  table_name text not null,
  row_id uuid,
  action text not null,
  before jsonb,
  after jsonb
);
create index audit_log_idx on public.audit_log (org_id, at desc);

-- ── Who is asking ────────────────────────────────────────────────────────

create function private.me() returns public.members
language sql stable security definer set search_path = '' as $$
  select m from public.members m where m.user_id = auth.uid() and m.active
$$;

create function private.sees(p_centre uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m join public.centres c on c.org_id = m.org_id
    where m.user_id = auth.uid() and m.active and c.id = p_centre
      and (m.centre_id is null or m.centre_id = c.id))
$$;

create function private.manages(p_centre uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.sees(p_centre) and exists (
    select 1 from public.members m
    where m.user_id = auth.uid() and m.active and m.role in ('owner', 'manager'))
$$;

create function private.owns(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m
    where m.user_id = auth.uid() and m.active and m.role = 'owner' and m.org_id = p_org)
$$;

create function private.in_org(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m
    where m.user_id = auth.uid() and m.active and m.org_id = p_org)
$$;

create function private.child_centre(p_child uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select centre_id from public.children where id = p_child
$$;

-- Which colleagues can I see? Everyone in reach of my centre.
create function private.sees_member(p_org uuid, p_centre uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m
    where m.user_id = auth.uid() and m.active and m.org_id = p_org
      and (m.centre_id is null or p_centre is null or m.centre_id = p_centre))
$$;

-- Owners manage everyone. A manager manages only staff of centres they run.
create function private.manages_member(p_org uuid, p_centre uuid, p_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (private.owns(p_org)
          and (p_centre is null or exists (select 1 from public.centres c where c.id = p_centre and c.org_id = p_org)))
      or (p_role = 'staff' and private.manages(p_centre)
          and exists (select 1 from public.centres c where c.id = p_centre and c.org_id = p_org))
$$;

create function private.centre_day(p_centre uuid, p_at timestamptz default now()) returns date
language sql stable security definer set search_path = '' as $$
  select (p_at at time zone c.timezone)::date from public.centres c where c.id = p_centre
$$;

-- ── Enrolment is blocked until the file is complete ──────────────────────

create function private.enrolment_gaps(p_child uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select array_remove(array[
    case when c.date_of_birth is null then 'Date of birth' end,
    case when c.start_date is null then 'Start date' end,
    case when c.room_id is null then 'Room' end,
    case when c.allergy_status = 'unknown' then 'Allergy check with the parent' end,
    case when c.allergy_status = 'has' and not exists (select 1 from public.child_allergies a where a.child_id = c.id)
      then 'Allergy details' end,
    case when not exists (select 1 from public.child_contacts k where k.child_id = c.id and k.is_guardian)
      then 'A parent or guardian' end,
    case when not exists (select 1 from public.child_contacts k where k.child_id = c.id and k.collection = 'allowed')
      then 'Someone allowed to collect' end,
    case when not exists (select 1 from public.child_contacts k where k.child_id = c.id and k.is_emergency)
      then 'An emergency contact' end
  ], null) from public.children c where c.id = p_child
$$;

create function public.enrolment_gaps(p_child uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.sees(private.child_centre(p_child)) then raise exception 'You do not have access to this child.'; end if;
  return private.enrolment_gaps(p_child);
end $$;

create function private.check_enrolled_child() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_child uuid;
  v_gaps text[];
begin
  if tg_table_name = 'children' then
    v_child := new.id;
    if new.room_id is not null and not exists (
      select 1 from public.rooms r where r.id = new.room_id and r.centre_id = new.centre_id) then
      raise exception 'That room belongs to another centre.';
    end if;
    if new.allergy_status = 'none' and exists (select 1 from public.child_allergies a where a.child_id = new.id) then
      raise exception 'Remove the recorded allergies before marking "no known allergies".';
    end if;
    if tg_op = 'UPDATE' and (new.status <> 'enrolled' or new.centre_id <> old.centre_id)
       and exists (select 1 from public.attendance a where a.child_id = new.id and a.signed_out_at is null) then
      raise exception 'This child is signed in. Sign them out first.';
    end if;
  else
    v_child := coalesce(new.child_id, old.child_id);
    if tg_op = 'UPDATE' and new.child_id <> old.child_id then
      raise exception 'A record cannot be moved to another child.';
    end if;
  end if;
  if exists (select 1 from public.children c where c.id = v_child and c.status = 'enrolled') then
    v_gaps := private.enrolment_gaps(v_child);
    if cardinality(v_gaps) > 0 then
      raise exception 'An enrolled child must have: %.', array_to_string(v_gaps, ', ');
    end if;
  end if;
  return null;
end $$;

create trigger children_check after insert or update on public.children
  for each row execute function private.check_enrolled_child();
create trigger contacts_check after update or delete on public.child_contacts
  for each row execute function private.check_enrolled_child();
create trigger allergies_check after update or delete on public.child_allergies
  for each row execute function private.check_enrolled_child();

-- Adding an allergy always flips the child's status, so the warning shows everywhere.
create function private.mark_allergy() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.children set allergy_status = 'has' where id = new.child_id and allergy_status <> 'has';
  return null;
end $$;
create trigger allergies_mark after insert on public.child_allergies
  for each row execute function private.mark_allergy();

create function private.keep_an_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and old.active and not (new.role = 'owner' and new.active)
     and not exists (select 1 from public.members m
       where m.org_id = old.org_id and m.id <> old.id and m.role = 'owner' and m.active and m.user_id is not null) then
    raise exception 'There must always be at least one active owner who can sign in.';
  end if;
  return new;
end $$;
create trigger members_keep_owner before update on public.members
  for each row execute function private.keep_an_owner();

-- ── Audit trail ──────────────────────────────────────────────────────────

create function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_child uuid := case when tg_table_name = 'children' then (v_row->>'id')::uuid else (v_row->>'child_id')::uuid end;
  v_centre uuid := case when tg_table_name = 'centres' then (v_row->>'id')::uuid
                        else coalesce((v_row->>'centre_id')::uuid, private.child_centre(v_child)) end;
begin
  if v_old = v_new then return null; end if;
  insert into public.audit_log (org_id, centre_id, child_id, member_id, table_name, row_id, action, before, after)
  values (coalesce((v_row->>'org_id')::uuid, (select org_id from public.centres where id = v_centre)),
          v_centre, v_child, (private.me()).id, tg_table_name, (v_row->>'id')::uuid, lower(tg_op), v_old, v_new);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['centres', 'members', 'rooms', 'children', 'child_allergies', 'child_contacts',
                           'attendance', 'absences', 'daily_entries', 'incidents'] loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function private.audit()', t || '_audit', t);
  end loop;
end $$;

-- ── Actions ──────────────────────────────────────────────────────────────

-- First sign-in: link the login to the staff record that carries its email.
create function public.claim_membership() returns setof public.members
language plpgsql security definer set search_path = '' as $$
declare v_email text;
begin
  if not exists (select 1 from public.members where user_id = auth.uid()) then
    select u.email into v_email from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null;
    if v_email is not null then
      update public.members set user_id = auth.uid()
        where lower(email) = lower(v_email) and user_id is null and active;
    end if;
  end if;
  return query select * from public.members where user_id = auth.uid() and active;
end $$;

create function private.require_staff(p_child uuid) returns public.children
language plpgsql stable security definer set search_path = '' as $$
declare v public.children;
begin
  select * into v from public.children where id = p_child;
  if v.id is null or not private.sees(v.centre_id) then
    raise exception 'You do not have access to this child.';
  end if;
  return v;
end $$;

create function public.sign_in(p_child uuid, p_brought_by text, p_mood text default null,
                               p_note text default null, p_return_checked boolean default false)
returns public.attendance
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  v_open public.attendance;
  r public.attendance;
begin
  if c.status <> 'enrolled' then raise exception '% is not enrolled.', c.first_name; end if;
  if btrim(coalesce(p_brought_by, '')) = '' then raise exception 'Record who brought the child.'; end if;
  select * into v_open from public.attendance where child_id = p_child and signed_out_at is null;
  if v_open.id is not null then
    raise exception '% is already signed in (since %).', c.first_name, to_char(v_open.day, 'DD Mon');
  end if;
  if exists (select 1 from public.absences where child_id = p_child and return_check and return_checked_at is null) then
    if not coalesce(p_return_checked, false) then
      raise exception 'Return check needed: confirm % is well enough to come back.', c.first_name;
    end if;
    update public.absences set return_checked_at = now(), return_checked_by = (private.me()).id
      where child_id = p_child and return_check and return_checked_at is null;
  end if;
  insert into public.attendance (centre_id, child_id, day, signed_in_at, signed_in_by, brought_by, mood, arrival_note)
  values (c.centre_id, c.id, private.centre_day(c.centre_id), now(), (private.me()).id,
          btrim(p_brought_by), p_mood, nullif(btrim(p_note), ''))
  returning * into r;
  return r;
end $$;

-- A child leaves only with a listed person whose identity was checked.
-- Anyone else needs a manager, and a guardian's confirmation on record.
create function public.sign_out(p_child uuid, p_contact uuid default null, p_identity_checked boolean default false,
                                p_other_name text default null, p_confirmed_by text default null, p_note text default null)
returns public.attendance
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  k public.child_contacts;
  v_name text;
  r public.attendance;
begin
  if not coalesce(p_identity_checked, false) then
    raise exception 'Check the identity of the person collecting first.';
  end if;
  if p_contact is not null then
    select * into k from public.child_contacts where id = p_contact and child_id = p_child;
    if k.id is null or k.collection <> 'allowed' then
      raise exception 'This person is not allowed to collect %. Do not release the child. Call the manager.', c.first_name;
    end if;
    v_name := k.full_name;
  else
    if not private.manages(c.centre_id) then
      raise exception 'Only a manager can release a child to someone who is not on the list.';
    end if;
    v_name := btrim(coalesce(p_other_name, ''));
    if v_name = '' or btrim(coalesce(p_confirmed_by, '')) = '' then
      raise exception 'Record who is collecting and how the parent confirmed it.';
    end if;
    if exists (select 1 from public.child_contacts where child_id = p_child and collection = 'blocked'
               and lower(btrim(full_name)) = lower(v_name)) then
      raise exception '% must not collect this child.', v_name;
    end if;
  end if;
  update public.attendance set signed_out_at = now(), signed_out_by = (private.me()).id,
      collected_by_contact = p_contact, collected_by_name = v_name,
      release_confirmed_by = case when p_contact is null then btrim(p_confirmed_by) end,
      departure_note = nullif(btrim(p_note), '')
    where child_id = p_child and signed_out_at is null
      and day = private.centre_day(c.centre_id)
    returning * into r;
  if r.id is null then
    raise exception '% has no open sign-in for today. A manager can correct earlier days.', c.first_name;
  end if;
  update public.daily_entries set ended_at = now()
    where child_id = p_child and kind = 'nap' and ended_at is null and voided_at is null;
  return r;
end $$;

create function public.correct_attendance(p_id uuid, p_in timestamptz, p_out timestamptz, p_collected_by text, p_reason text)
returns public.attendance
language plpgsql security definer set search_path = '' as $$
declare r public.attendance;
begin
  select * into r from public.attendance where id = p_id;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can correct attendance.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason for the correction.'; end if;
  if p_in is null or p_in > now() or p_out > now() then raise exception 'Times cannot be empty or in the future.'; end if;
  if p_out < p_in then raise exception 'The sign-out time is before the sign-in time.'; end if;
  if private.centre_day(r.centre_id, p_in) <> r.day or private.centre_day(r.centre_id, p_out) <> r.day then
    raise exception 'Both times must be on the day of this record.';
  end if;
  if p_out is null and r.signed_out_at is not null then raise exception 'A completed record needs a sign-out time.'; end if;
  if p_out is not null and btrim(coalesce(p_collected_by, r.collected_by_name, '')) = '' then
    raise exception 'Record who collected the child.';
  end if;
  update public.attendance set signed_in_at = p_in, signed_out_at = p_out,
      signed_out_by = case when p_out is not null then coalesce(signed_out_by, (private.me()).id) end,
      collected_by_name = coalesce(nullif(btrim(p_collected_by), ''), collected_by_name),
      corrected_by = (private.me()).id, corrected_at = now(), correction_reason = btrim(p_reason)
    where id = p_id returning * into r;
  if p_out is not null then
    update public.daily_entries set ended_at = greatest(at, p_out)
      where child_id = r.child_id and day = r.day and kind = 'nap' and ended_at is null and voided_at is null;
  end if;
  return r;
end $$;

create function public.record_absence(p_child uuid, p_day date, p_reason text, p_symptom text default null,
                                      p_return_check boolean default false, p_note text default null)
returns public.absences
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  r public.absences;
begin
  if c.status <> 'enrolled' then raise exception '% is not enrolled.', c.first_name; end if;
  if p_reason = 'illness' and btrim(coalesce(p_symptom, '')) = '' then raise exception 'Record the symptom.'; end if;
  if exists (select 1 from public.attendance where child_id = p_child and day = p_day) then
    raise exception '% was signed in that day.', c.first_name;
  end if;
  insert into public.absences as a (centre_id, child_id, day, reason, symptom, return_check, note, recorded_by)
  values (c.centre_id, c.id, p_day, p_reason, case when p_reason = 'illness' then lower(btrim(p_symptom)) end,
          coalesce(p_return_check, false), nullif(btrim(p_note), ''), (private.me()).id)
  on conflict (child_id, day) do update set reason = excluded.reason, symptom = excluded.symptom,
    return_check = excluded.return_check, note = excluded.note,
    recorded_by = excluded.recorded_by, recorded_at = now()
  returning * into r;
  return r;
end $$;

-- One entry for one child or a whole room, all or nothing.
create function public.log_entries(p_children uuid[], p_kind text, p_at timestamptz default now(),
                                   p_ended_at timestamptz default null, p_details jsonb default '{}', p_note text default null)
returns setof public.daily_entries
language plpgsql security definer set search_path = '' as $$
declare
  v_child uuid;
  c public.children;
  v_details jsonb := coalesce(p_details, '{}');
  v_at timestamptz := coalesce(p_at, now());
  v_note text := nullif(btrim(p_note), '');
  r public.daily_entries;
begin
  if cardinality(p_children) is null or cardinality(p_children) = 0 then raise exception 'Choose at least one child.'; end if;
  if v_at > now() + interval '1 minute' or p_ended_at > now() + interval '1 minute' then
    raise exception 'The time is in the future.';
  end if;
  if p_ended_at < v_at then raise exception 'The end time is before the start time.'; end if;
  if p_ended_at is not null and p_kind <> 'nap' then raise exception 'Only naps have an end time.'; end if;
  if p_kind = 'meal' and (coalesce(v_details->>'meal', '') not in ('breakfast', 'morning_snack', 'lunch', 'afternoon_snack')
      or coalesce(v_details->>'ate', '') not in ('all', 'most', 'some', 'little', 'none')) then
    raise exception 'Choose the meal and how much was eaten.';
  end if;
  if p_kind = 'bottle' and coalesce(v_details->>'taken_ml', '') !~ '^\d{1,4}$' then
    raise exception 'Record how many ml were taken.';
  end if;
  if p_kind = 'nappy' and coalesce(v_details->>'state', '') not in ('wet', 'soiled', 'dry') then
    raise exception 'Choose wet, soiled or dry.';
  end if;
  if p_kind in ('activity', 'health', 'character', 'note') and v_note is null then
    raise exception 'Write what you saw.';
  end if;
  for v_child in select distinct unnest(p_children) loop
    c := private.require_staff(v_child);
    if private.centre_day(c.centre_id, v_at) <> private.centre_day(c.centre_id) and not private.manages(c.centre_id) then
      raise exception 'Only a manager can add to an earlier day.';
    end if;
    if not exists (select 1 from public.attendance a where a.child_id = v_child
                   and a.day = private.centre_day(c.centre_id, v_at)) then
      raise exception '% was not signed in that day.', c.first_name;
    end if;
    if p_kind in ('meal', 'bottle') and c.allergy_status <> 'none'
       and coalesce(v_details->>'allergy_checked', '') <> 'true' then
      raise exception 'Confirm the allergy check for % before recording food.', c.first_name;
    end if;
    if p_kind = 'nap' and p_ended_at is null and exists (select 1 from public.daily_entries e where e.child_id = v_child
        and e.kind = 'nap' and e.ended_at is null and e.voided_at is null) then
      raise exception '% is already asleep.', c.first_name;
    end if;
    insert into public.daily_entries (centre_id, child_id, day, kind, at, ended_at, details, note, recorded_by)
    values (c.centre_id, v_child, private.centre_day(c.centre_id, v_at), p_kind, v_at, p_ended_at, v_details, v_note, (private.me()).id)
    returning * into r;
    return next r;
  end loop;
end $$;

create function public.end_nap(p_id uuid, p_at timestamptz default now(), p_quality text default null)
returns public.daily_entries
language plpgsql security definer set search_path = '' as $$
declare r public.daily_entries;
begin
  select * into r from public.daily_entries where id = p_id and kind = 'nap' and voided_at is null;
  if r.id is null or not private.sees(r.centre_id) then raise exception 'Nap not found.'; end if;
  if r.ended_at is not null then raise exception 'This nap has already ended.'; end if;
  if p_at < r.at or p_at > now() + interval '1 minute' then raise exception 'Check the wake-up time.'; end if;
  update public.daily_entries set ended_at = p_at,
      details = details || case when p_quality in ('settled', 'restless') then jsonb_build_object('quality', p_quality) else '{}' end
    where id = p_id returning * into r;
  return r;
end $$;

create function public.void_entry(p_id uuid, p_reason text) returns public.daily_entries
language plpgsql security definer set search_path = '' as $$
declare r public.daily_entries;
begin
  select * into r from public.daily_entries where id = p_id;
  if r.id is null or not private.sees(r.centre_id) then raise exception 'Entry not found.'; end if;
  if not (private.manages(r.centre_id)
          or (r.recorded_by = (private.me()).id and r.day = private.centre_day(r.centre_id))) then
    raise exception 'Only a manager, or the person who wrote it today, can remove an entry.';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason.'; end if;
  if r.voided_at is not null then raise exception 'Already removed.'; end if;
  update public.daily_entries set voided_at = now(), voided_by = (private.me()).id, void_reason = btrim(p_reason)
    where id = p_id returning * into r;
  return r;
end $$;

create function public.report_incident(p_centre uuid, p_child uuid, p_occurred_at timestamptz, p_type text, p_severity int,
                                       p_location text, p_description text, p_action text)
returns public.incidents
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_day text;
  v_prefix text;
  r public.incidents;
begin
  if not private.sees(p_centre) then raise exception 'You do not have access to this centre.'; end if;
  if p_child is not null and private.child_centre(p_child) is distinct from p_centre then
    raise exception 'That child belongs to another centre.';
  end if;
  if p_occurred_at is null or p_occurred_at > now() + interval '1 minute' then raise exception 'Check when it happened.'; end if;
  if btrim(coalesce(p_location, '')) = '' or btrim(coalesce(p_description, '')) = '' or btrim(coalesce(p_action, '')) = '' then
    raise exception 'Record where it happened, what happened and what was done.';
  end if;
  select code into v_code from public.centres where id = p_centre;
  v_day := to_char(private.centre_day(p_centre, p_occurred_at), 'YYYYMMDD');
  v_prefix := 'INC-' || v_code || '-' || v_day || '-';
  -- Centre codes repeat between organisations, so take the next free number overall.
  perform pg_advisory_xact_lock(hashtext(v_prefix));
  insert into public.incidents (ref, centre_id, child_id, occurred_at, type, severity, location, description, action_taken, reported_by)
  values (v_prefix || lpad(((select count(*) from public.incidents where ref like v_prefix || '%') + 1)::text, 2, '0'),
          p_centre, p_child, p_occurred_at, p_type, p_severity, btrim(p_location), btrim(p_description), btrim(p_action), (private.me()).id)
  returning * into r;
  return r;
end $$;

create function public.incident_parent_informed(p_id uuid, p_name text, p_at timestamptz default now())
returns public.incidents
language plpgsql security definer set search_path = '' as $$
declare r public.incidents;
begin
  select * into r from public.incidents where id = p_id;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can record this.'; end if;
  if r.closed_at is not null then raise exception 'This incident is closed.'; end if;
  if btrim(coalesce(p_name, '')) = '' then raise exception 'Record who you spoke to.'; end if;
  if p_at > now() + interval '1 minute' or p_at < r.occurred_at then raise exception 'Check the time.'; end if;
  update public.incidents set parent_informed_at = p_at, parent_informed_name = btrim(p_name),
      parent_informed_by = (private.me()).id where id = p_id returning * into r;
  return r;
end $$;

create function public.close_incident(p_id uuid, p_root_cause text, p_prevention text) returns public.incidents
language plpgsql security definer set search_path = '' as $$
declare r public.incidents;
begin
  select * into r from public.incidents where id = p_id;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can close an incident.'; end if;
  if r.closed_at is not null then raise exception 'Already closed.'; end if;
  if r.child_id is not null and r.parent_informed_at is null and r.type <> 'safeguarding' then
    raise exception 'Record that the parent was informed first.';
  end if;
  if btrim(coalesce(p_root_cause, '')) = '' or btrim(coalesce(p_prevention, '')) = '' then
    raise exception 'Record the cause and what will prevent it.';
  end if;
  update public.incidents set root_cause = btrim(p_root_cause), prevention = btrim(p_prevention),
      closed_at = now(), closed_by = (private.me()).id where id = p_id returning * into r;
  return r;
end $$;

-- ── Access rules ─────────────────────────────────────────────────────────

do $$
declare t text;
begin
  foreach t in array array['organisations', 'centres', 'members', 'rooms', 'children', 'child_allergies',
      'child_contacts', 'attendance', 'absences', 'daily_entries', 'incidents', 'audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

create policy read on public.organisations for select to authenticated using (private.in_org(id));
create policy read on public.centres for select to authenticated using (private.sees(id));
create policy add on public.centres for insert to authenticated with check (private.owns(org_id));
create policy edit on public.centres for update to authenticated using (private.manages(id)) with check (private.manages(id));
create policy read on public.members for select to authenticated using (private.sees_member(org_id, centre_id));
create policy add on public.members for insert to authenticated with check (private.manages_member(org_id, centre_id, role));
create policy edit on public.members for update to authenticated
  using (private.manages_member(org_id, centre_id, role)) with check (private.manages_member(org_id, centre_id, role));
create policy read on public.rooms for select to authenticated using (private.sees(centre_id));
create policy add on public.rooms for insert to authenticated with check (private.manages(centre_id));
create policy edit on public.rooms for update to authenticated using (private.manages(centre_id)) with check (private.manages(centre_id));
create policy read on public.children for select to authenticated using (private.sees(centre_id));
create policy add on public.children for insert to authenticated with check (private.manages(centre_id));
create policy edit on public.children for update to authenticated using (private.manages(centre_id)) with check (private.manages(centre_id));
create policy read on public.child_allergies for select to authenticated using (private.sees(private.child_centre(child_id)));
create policy change on public.child_allergies for all to authenticated
  using (private.manages(private.child_centre(child_id))) with check (private.manages(private.child_centre(child_id)));
create policy read on public.child_contacts for select to authenticated using (private.sees(private.child_centre(child_id)));
create policy change on public.child_contacts for all to authenticated
  using (private.manages(private.child_centre(child_id))) with check (private.manages(private.child_centre(child_id)));
create policy read on public.attendance for select to authenticated using (private.sees(centre_id));
create policy read on public.absences for select to authenticated using (private.sees(centre_id));
create policy read on public.daily_entries for select to authenticated using (private.sees(centre_id));
-- Incidents can be sensitive: staff see their own reports, managers see all.
create policy read on public.incidents for select to authenticated
  using (private.manages(centre_id) or (private.sees(centre_id) and reported_by = (private.me()).id));
create policy read on public.audit_log for select to authenticated
  using (private.owns(org_id) or private.manages(centre_id));

-- Attendance, daily entries, absences and incidents change only through the actions above.
grant insert (org_id, name, code, phone, address, opens_at, closes_at, absence_followup_at) on public.centres to authenticated;
grant update (name, phone, address, opens_at, closes_at, absence_followup_at, active) on public.centres to authenticated;
grant insert (org_id, centre_id, full_name, email, phone, role) on public.members to authenticated;
grant update (centre_id, full_name, phone, role, active) on public.members to authenticated;
grant insert (centre_id, name, min_age_months, max_age_months, capacity, children_per_staff) on public.rooms to authenticated;
grant update (name, min_age_months, max_age_months, capacity, children_per_staff, active) on public.rooms to authenticated;
grant insert, update on public.children to authenticated;
grant insert, update, delete on public.child_allergies, public.child_contacts to authenticated;

revoke execute on all functions in schema public, private from public, anon, authenticated;
grant execute on all functions in schema public to authenticated;
grant execute on function private.me(), private.sees(uuid), private.manages(uuid), private.owns(uuid), private.in_org(uuid),
  private.child_centre(uuid), private.sees_member(uuid, uuid), private.manages_member(uuid, uuid, text) to authenticated;
alter default privileges in schema public revoke execute on functions from public;

commit;
