-- Pikadon: medication. Run once, after 001_phase1.sql.
-- A medicine needs a guardian's signed permission. Each dose needs two staff:
-- one gives it, a different one signs as witness from their own login.

begin;

create table public.medications (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.children(id),
  name text not null check (btrim(name) <> ''),
  dose text not null check (btrim(dose) <> ''),
  route text not null check (route in ('mouth', 'inhaler', 'eye', 'ear', 'skin', 'injection', 'other')),
  reason text not null check (btrim(reason) <> ''),
  times time[] not null default '{}',               -- empty = only when needed
  when_needed text,                                 -- signs that mean it is needed
  min_hours_between numeric(4, 1) check (min_hours_between > 0),
  max_per_day int not null check (max_per_day between 1 and 24),
  starts_on date not null,
  ends_on date not null,
  storage text,
  instructions text,
  permission_by_contact uuid references public.child_contacts(id) on delete set null,
  permission_by_name text not null,
  permission_signed_on date not null,
  added_by uuid not null references public.members(id),
  added_at timestamptz not null default now(),
  stopped_at timestamptz,
  stopped_by uuid references public.members(id),
  stop_reason text,
  check (ends_on >= starts_on),
  check (cardinality(times) < 2 or min_hours_between is not null),
  check (cardinality(times) > 0 or (min_hours_between is not null and btrim(coalesce(when_needed, '')) <> ''))
);
create index medications_child_idx on public.medications (child_id);

create table public.medication_doses (
  id uuid primary key default gen_random_uuid(),
  medication_id uuid not null references public.medications(id),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  day date not null,
  slot time,                                        -- the planned time, empty when "as needed"
  outcome text not null check (outcome in ('given', 'refused', 'missed')),
  at timestamptz not null,
  dose text,
  note text,
  given_by uuid not null references public.members(id),
  recorded_at timestamptz not null default now(),
  witness_id uuid references public.members(id),
  witnessed_at timestamptz,
  witness_agrees boolean,
  witness_note text,
  resolved_at timestamptz,
  resolved_by uuid references public.members(id),
  resolve_note text,
  voided_at timestamptz,
  voided_by uuid references public.members(id),
  void_reason text,
  check (witness_id is distinct from given_by),
  check ((outcome = 'given') = (witness_id is not null))
);
create index medication_doses_day_idx on public.medication_doses (centre_id, day);
create index medication_doses_med_idx on public.medication_doses (medication_id, at);
create unique index medication_doses_one_per_slot on public.medication_doses (medication_id, day, slot)
  where outcome <> 'refused' and voided_at is null and slot is not null;

create trigger medications_audit after insert or update or delete on public.medications
  for each row execute function private.audit();
create trigger medication_doses_audit after insert or update or delete on public.medication_doses
  for each row execute function private.audit();

-- A medicine is never edited: a new dose or time needs a new permission. Stop it and add it again.
create function public.add_medication(p_child uuid, p_name text, p_dose text, p_route text, p_reason text,
    p_starts date, p_ends date, p_permission_contact uuid, p_signed_on date, p_form_seen boolean,
    p_times time[] default '{}', p_when_needed text default null, p_min_hours numeric default null,
    p_max_per_day int default null, p_storage text default null, p_instructions text default null)
returns public.medications
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  k public.child_contacts;
  v_times time[] := (select coalesce(array_agg(distinct t order by t), '{}') from unnest(p_times) t where t is not null);
  r public.medications;
begin
  if not private.manages(c.centre_id) then raise exception 'Only a manager can add a medicine.'; end if;
  select * into k from public.child_contacts where id = p_permission_contact and child_id = p_child;
  if k.id is null or not k.is_guardian or k.collection = 'blocked' then
    raise exception 'Permission must come from a parent or guardian in the child''s file.';
  end if;
  if not coalesce(p_form_seen, false) then raise exception 'You need the signed permission form first.'; end if;
  if p_signed_on is null or p_signed_on > private.centre_day(c.centre_id) then raise exception 'Check the date the form was signed.'; end if;
  if p_starts is null or p_ends is null or p_ends < p_starts then raise exception 'Check the start and end dates.'; end if;
  if p_signed_on > p_starts then raise exception 'The form must be signed on or before the start date.'; end if;
  if p_ends < private.centre_day(c.centre_id) then raise exception 'The end date has passed.'; end if;
  if cardinality(v_times) = 0 and (p_min_hours is null or p_max_per_day is null or btrim(coalesce(p_when_needed, '')) = '') then
    raise exception 'For a medicine given only when needed, record the signs, the hours between doses and the most in a day.';
  end if;
  if cardinality(v_times) > 1 then
    if p_min_hours is null then raise exception 'Record the fewest hours allowed between doses.'; end if;
    if exists (select 1 from generate_series(2, cardinality(v_times)) i
        where v_times[i] - v_times[i - 1] < p_min_hours * interval '1 hour') then
      raise exception 'The planned times are closer together than the hours allowed between doses.';
    end if;
  end if;
  insert into public.medications (child_id, name, dose, route, reason, times, when_needed, min_hours_between, max_per_day,
      starts_on, ends_on, storage, instructions, permission_by_contact, permission_by_name, permission_signed_on, added_by)
  values (p_child, btrim(p_name), btrim(p_dose), p_route, btrim(p_reason), v_times,
      case when cardinality(v_times) = 0 then btrim(p_when_needed) end, p_min_hours,
      case when cardinality(v_times) > 0 then cardinality(v_times) else p_max_per_day end,
      p_starts, p_ends, nullif(btrim(p_storage), ''), nullif(btrim(p_instructions), ''), k.id, k.full_name, p_signed_on, (private.me()).id)
  returning * into r;
  return r;
end $$;

create function public.stop_medication(p_id uuid, p_reason text) returns public.medications
language plpgsql security definer set search_path = '' as $$
declare r public.medications;
begin
  select * into r from public.medications where id = p_id for update;
  if r.id is null or not private.manages(private.child_centre(r.child_id)) then raise exception 'Only a manager can stop a medicine.'; end if;
  if r.stopped_at is not null then raise exception 'Already stopped.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason.'; end if;
  update public.medications set stopped_at = now(), stopped_by = (private.me()).id, stop_reason = btrim(p_reason)
    where id = p_id returning * into r;
  return r;
end $$;

create function public.record_dose(p_medication uuid, p_outcome text, p_slot time default null, p_at timestamptz default now(),
                                   p_witness uuid default null, p_checked boolean default false, p_note text default null)
returns public.medication_doses
language plpgsql security definer set search_path = '' as $$
declare
  med public.medications;
  c public.children;
  v_me uuid := (private.me()).id;
  v_at timestamptz := coalesce(p_at, now());
  v_day date;
  v_note text := nullif(btrim(p_note), '');
  v_near timestamptz;
  r public.medication_doses;
begin
  -- The lock makes two people recording at once wait for each other, so a dose cannot be given twice.
  select * into med from public.medications where id = p_medication for update;
  if med.id is null then raise exception 'Medicine not found.'; end if;
  c := private.require_staff(med.child_id);
  v_day := private.centre_day(c.centre_id);
  if p_outcome is null or p_outcome not in ('given', 'refused', 'missed') then raise exception 'Choose what happened.'; end if;
  if med.stopped_at is not null then raise exception 'This medicine was stopped. Do not give it.'; end if;
  if v_day < med.starts_on or v_day > med.ends_on then
    raise exception 'The parent''s permission does not cover today. Do not give it.';
  end if;
  if v_at > now() + interval '1 minute' or private.centre_day(c.centre_id, v_at) <> v_day then
    raise exception 'The time must be today and not in the future.';
  end if;
  if (cardinality(med.times) > 0) <> (p_slot is not null) or (p_slot is not null and not p_slot = any (med.times)) then
    raise exception 'Choose one of the planned times.';
  end if;
  if p_slot is not null and exists (select 1 from public.medication_doses d where d.medication_id = med.id and d.day = v_day
      and d.slot = p_slot and d.outcome <> 'refused' and d.voided_at is null) then
    raise exception 'The % dose is already recorded today. Do not give it again.', to_char(p_slot, 'HH24:MI');
  end if;
  if p_outcome = 'missed' and p_slot is null then raise exception 'Only a planned dose can be missed.'; end if;
  if p_outcome <> 'given' and v_note is null then raise exception 'Say why it was not given.'; end if;
  if p_outcome <> 'missed' and not exists (select 1 from public.attendance a where a.child_id = c.id and a.signed_out_at is null
      and a.day = v_day and v_at >= date_trunc('minute', a.signed_in_at)) then
    raise exception '% was not signed in at that time.', c.first_name;
  end if;

  if p_outcome = 'given' then
    if not coalesce(p_checked, false) then raise exception 'Check the child, medicine, dose, time and label first.'; end if;
    if p_witness is null or p_witness = v_me then raise exception 'A second staff member must witness the dose.'; end if;
    if not exists (select 1 from public.members m join public.centres ce on ce.org_id = m.org_id
        where m.id = p_witness and m.active and m.user_id is not null and ce.id = c.centre_id
          and (m.centre_id is null or m.centre_id = c.centre_id)) then
      raise exception 'The witness must be active staff at this centre, with their own login.';
    end if;
    if p_slot is not null and (v_at at time zone (select timezone from public.centres where id = c.centre_id))::time
        < greatest(p_slot, '01:00') - interval '1 hour' then
      raise exception 'Too early. This dose is planned for %.', to_char(p_slot, 'HH24:MI');
    end if;
    if (select count(*) from public.medication_doses d where d.medication_id = med.id and d.day = v_day
        and d.outcome = 'given' and d.voided_at is null) >= med.max_per_day then
      raise exception 'The most allowed in a day has been given. Do not give more.';
    end if;
    if med.min_hours_between is not null then
      select d.at into v_near from public.medication_doses d where d.medication_id = med.id and d.outcome = 'given'
          and d.voided_at is null and abs(extract(epoch from d.at - v_at)) < med.min_hours_between * 3600
        order by d.at desc limit 1;
      if v_near is not null then
        raise exception 'Too soon. A dose was given at %, and doses must be % hours apart.',
          (select to_char(v_near at time zone timezone, 'HH24:MI') from public.centres where id = c.centre_id),
          trim(trailing '.' from trim(trailing '0' from med.min_hours_between::text));
      end if;
    end if;
  end if;

  insert into public.medication_doses (medication_id, centre_id, child_id, day, slot, outcome, at, dose, note, given_by, witness_id)
  values (med.id, c.centre_id, c.id, v_day, p_slot, p_outcome, v_at, case when p_outcome = 'given' then med.dose end, v_note, v_me,
          case when p_outcome = 'given' then p_witness end)
  returning * into r;
  return r;
end $$;

create function public.witness_dose(p_id uuid, p_agree boolean, p_note text default null) returns public.medication_doses
language plpgsql security definer set search_path = '' as $$
declare r public.medication_doses;
begin
  select * into r from public.medication_doses where id = p_id for update;
  if r.id is null or not private.sees(r.centre_id) or r.witness_id is distinct from (private.me()).id then
    raise exception 'Only the named witness can sign this dose.';
  end if;
  if r.voided_at is not null or r.witnessed_at is not null or r.resolved_at is not null then raise exception 'This dose no longer needs your signature.'; end if;
  if p_agree is null then raise exception 'Say whether you saw it.'; end if;
  if not p_agree and btrim(coalesce(p_note, '')) = '' then raise exception 'Say what was different.'; end if;
  update public.medication_doses set witnessed_at = now(), witness_agrees = p_agree, witness_note = nullif(btrim(p_note), '')
    where id = p_id returning * into r;
  return r;
end $$;

-- A manager closes a dose the witness disputed, or never signed.
create function public.resolve_dose(p_id uuid, p_note text) returns public.medication_doses
language plpgsql security definer set search_path = '' as $$
declare r public.medication_doses;
begin
  select * into r from public.medication_doses where id = p_id for update;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can do this.'; end if;
  if r.given_by = (private.me()).id then raise exception 'Another manager must review a dose you gave.'; end if;
  if r.outcome <> 'given' or r.voided_at is not null or r.resolved_at is not null or coalesce(r.witness_agrees, false) then
    raise exception 'This dose does not need a review.';
  end if;
  if btrim(coalesce(p_note, '')) = '' then raise exception 'Record what you found.'; end if;
  update public.medication_doses set resolved_at = now(), resolved_by = (private.me()).id, resolve_note = btrim(p_note)
    where id = p_id returning * into r;
  return r;
end $$;

create function public.void_dose(p_id uuid, p_reason text) returns public.medication_doses
language plpgsql security definer set search_path = '' as $$
declare r public.medication_doses;
begin
  select * into r from public.medication_doses where id = p_id for update;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can remove a dose record.'; end if;
  if r.voided_at is not null then raise exception 'Already removed.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason.'; end if;
  update public.medication_doses set voided_at = now(), voided_by = (private.me()).id, void_reason = btrim(p_reason)
    where id = p_id returning * into r;
  return r;
end $$;

alter table public.medications enable row level security;
alter table public.medication_doses enable row level security;
revoke all on public.medications, public.medication_doses from anon, authenticated;
grant select on public.medications, public.medication_doses to authenticated;
create policy read on public.medications for select to authenticated using (private.sees(private.child_centre(child_id)));
create policy read on public.medication_doses for select to authenticated using (private.sees(centre_id));

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

commit;
