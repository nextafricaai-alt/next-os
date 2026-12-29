-- Pikadon, Phase 3: parents. Run once, after 003_billing.sql.
-- Parents never read the centre's tables. They get only what the parent_ functions below return,
-- and only for children whose file lists their confirmed email with parent access switched on.

begin;

alter table public.child_contacts add column app_access boolean not null default false;
alter table public.child_contacts add column sees_fees boolean not null default false;

create function private.contact_access() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not new.is_guardian or new.collection = 'blocked' then new.app_access := false; end if;
  if new.app_access and btrim(coalesce(new.email, '')) !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'Add their email address before giving parent access.';
  end if;
  new.email := nullif(btrim(new.email), '');
  if not new.app_access then new.sees_fees := false; end if;
  return new;
end $$;
create trigger contacts_access before insert or update on public.child_contacts
  for each row execute function private.contact_access();
create index child_contacts_email_idx on public.child_contacts (lower(email)) where app_access;

create table public.daily_updates (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  day date not null,
  moment text not null check (btrim(moment) <> ''),
  note text,
  tomorrow text,
  sent_by uuid not null references public.members(id),
  sent_at timestamptz not null default now(),
  unique (child_id, day)
);
create index daily_updates_day_idx on public.daily_updates (centre_id, day);

create table public.photos (                              -- the picture itself is in storage, as <id>.jpg
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  day date not null,
  caption text,
  added_by uuid not null references public.members(id),
  added_at timestamptz not null default now()
);
create index photos_day_idx on public.photos (centre_id, day desc);
create table public.photo_children (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.photos(id) on delete cascade,
  child_id uuid not null references public.children(id),
  unique (photo_id, child_id)
);
create index photo_children_child_idx on public.photo_children (child_id);

create table public.messages (                            -- one private thread per guardian
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  contact_id uuid references public.child_contacts(id) on delete set null,
  member_id uuid references public.members(id),            -- empty = written by the parent
  sender_name text not null,
  body text not null check (btrim(body) <> '' and length(body) <= 2000),
  sent_at timestamptz not null default now(),
  read_at timestamptz
);
create index messages_thread_idx on public.messages (contact_id, sent_at);
create index messages_unread_idx on public.messages (centre_id) where read_at is null and member_id is null;

create table public.notices (                             -- one-way, to every parent at the centre
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  title text not null check (btrim(title) <> ''),
  body text not null check (btrim(body) <> ''),
  sent_by uuid not null references public.members(id),
  sent_at timestamptz not null default now(),
  removed_at timestamptz
);
create index notices_centre_idx on public.notices (centre_id, sent_at desc);

create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  area text not null check (area in ('language', 'gross_motor', 'fine_motor', 'social', 'thinking')),
  skill text not null check (btrim(skill) <> ''),
  status text not null check (status in ('achieved', 'emerging', 'not_yet')),
  evidence text not null check (btrim(evidence) <> ''),
  observed_on date not null,
  recorded_by uuid not null references public.members(id),
  recorded_at timestamptz not null default now()
);
create index milestones_child_idx on public.milestones (child_id, observed_on desc);

create table public.concerns (                            -- never shown to parents in the app: spoken in person first
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  observation text not null check (btrim(observation) <> ''),
  raised_by uuid not null references public.members(id),
  raised_at timestamptz not null default now(),
  parent_told_on date,
  next_step text,
  settled_by uuid references public.members(id)
);
create index concerns_child_idx on public.concerns (child_id);

do $$
declare t text;
begin
  foreach t in array array['daily_updates', 'photos', 'photo_children', 'messages', 'notices', 'milestones', 'concerns'] loop
    if t <> 'messages' then
      execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', t || '_audit', t);
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy read on public.daily_updates for select to authenticated using (private.sees(centre_id));
create policy read on public.photos for select to authenticated using (private.sees(centre_id));
create policy read on public.photo_children for select to authenticated using (private.sees(private.child_centre(child_id)));
create policy read on public.messages for select to authenticated using (private.sees(centre_id));
create policy read on public.notices for select to authenticated using (private.sees(centre_id));
create policy read on public.milestones for select to authenticated using (private.sees(centre_id));
create policy read on public.concerns for select to authenticated
  using (private.manages(centre_id) or (private.sees(centre_id) and raised_by = (private.me()).id));

-- ── Who is this parent ───────────────────────────────────────────────────

create function private.my_contacts() returns setof public.child_contacts
language sql stable security definer set search_path = '' as $$
  select k.* from auth.users u
    join public.child_contacts k on lower(k.email) = lower(u.email) and k.app_access and k.is_guardian and k.collection <> 'blocked'
    join public.children c on c.id = k.child_id and c.status in ('enrolled', 'left')
  where u.id = auth.uid() and u.email_confirmed_at is not null
$$;
create function private.my_contact(p_child uuid) returns public.child_contacts
language plpgsql stable security definer set search_path = '' as $$
declare k public.child_contacts;
begin
  select * into k from private.my_contacts() m where m.child_id = p_child order by m.sees_fees desc, m.id limit 1;
  if k.id is null then raise exception 'You do not have access to this child.'; end if;
  return k;
end $$;

-- ── Staff actions ────────────────────────────────────────────────────────

create function public.send_update(p_child uuid, p_moment text, p_note text default null, p_tomorrow text default null)
returns public.daily_updates
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  v_day date := private.centre_day(c.centre_id);
  r public.daily_updates;
begin
  if not exists (select 1 from public.attendance where child_id = p_child and day = v_day) then
    raise exception '% was not here today.', c.first_name;
  end if;
  if btrim(coalesce(p_moment, '')) = '' then raise exception 'Write one true moment from today.'; end if;
  if exists (select 1 from public.incidents i where i.child_id = p_child and i.parent_informed_at is null and i.closed_at is null
             and i.type <> 'safeguarding' and private.centre_day(i.centre_id, i.occurred_at) = v_day) then
    raise exception 'A manager must speak to the parent about today''s incident first.';
  end if;
  insert into public.daily_updates as d (centre_id, child_id, day, moment, note, tomorrow, sent_by)
  values (c.centre_id, p_child, v_day, btrim(p_moment), nullif(btrim(p_note), ''), nullif(btrim(p_tomorrow), ''), (private.me()).id)
  on conflict (child_id, day) do update set moment = excluded.moment, note = excluded.note, tomorrow = excluded.tomorrow,
    sent_by = excluded.sent_by, sent_at = now()
  returning * into r;
  return r;
end $$;

create function public.add_photo(p_children uuid[], p_caption text default null) returns public.photos
language plpgsql security definer set search_path = '' as $$
declare
  c public.children;
  v_child uuid;
  v_centre uuid;
  r public.photos;
begin
  if coalesce(cardinality(p_children), 0) = 0 then raise exception 'Choose every child in the photo.'; end if;
  foreach v_child in array p_children loop
    c := private.require_staff(v_child);
    if v_centre is null then v_centre := c.centre_id; elsif v_centre <> c.centre_id then raise exception 'Choose children from one centre.'; end if;
    if not c.photo_consent then raise exception 'The parent of % has not agreed to photos.', c.first_name; end if;
  end loop;
  insert into public.photos (centre_id, day, caption, added_by)
  values (v_centre, private.centre_day(v_centre), nullif(btrim(p_caption), ''), (private.me()).id) returning * into r;
  insert into public.photo_children (photo_id, child_id) select r.id, x from (select distinct unnest(p_children) as x) t;
  return r;
end $$;

create function private.may_remove_photo(p public.photos) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.manages(p.centre_id) or (private.sees(p.centre_id) and p.added_by = (private.me()).id)
$$;
create function public.remove_photo(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.photos p where p.id = p_id and private.may_remove_photo(p);
  if not found then raise exception 'Only a manager, or the person who added it, can remove a photo.'; end if;
end $$;

create function public.send_message(p_contact uuid, p_body text) returns public.messages
language plpgsql security definer set search_path = '' as $$
declare
  k public.child_contacts;
  r public.messages;
begin
  select * into k from public.child_contacts where id = p_contact;
  if k.id is null or not private.sees(private.child_centre(k.child_id)) then raise exception 'You do not have access to this parent.'; end if;
  if not k.app_access then raise exception '% does not have parent access. Call them instead.', k.full_name; end if;
  insert into public.messages (centre_id, child_id, contact_id, member_id, sender_name, body)
  values (private.child_centre(k.child_id), k.child_id, k.id, (private.me()).id, (private.me()).full_name, btrim(p_body)) returning * into r;
  update public.messages set read_at = now() where contact_id = p_contact and member_id is null and read_at is null;
  return r;
end $$;
create function public.mark_messages_read(p_contact uuid) returns void
language sql security definer set search_path = '' as $$
  update public.messages set read_at = now() where contact_id = p_contact and member_id is null and read_at is null and private.sees(centre_id)
$$;

create function public.send_notice(p_centre uuid, p_title text, p_body text) returns public.notices
language plpgsql security definer set search_path = '' as $$
declare r public.notices;
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can send a notice.'; end if;
  if btrim(coalesce(p_title, '')) = '' or btrim(coalesce(p_body, '')) = '' then raise exception 'Write a title and a message.'; end if;
  insert into public.notices (centre_id, title, body, sent_by) values (p_centre, btrim(p_title), btrim(p_body), (private.me()).id) returning * into r;
  return r;
end $$;
create function public.remove_notice(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.notices set removed_at = now() where id = p_id and removed_at is null and private.manages(centre_id);
  if not found then raise exception 'Only a manager can remove a notice.'; end if;
end $$;

create function public.record_milestone(p_child uuid, p_area text, p_skill text, p_status text, p_evidence text, p_day date default null)
returns public.milestones
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  v_day date := coalesce(p_day, private.centre_day(c.centre_id));
  r public.milestones;
begin
  if btrim(coalesce(p_skill, '')) = '' or btrim(coalesce(p_evidence, '')) = '' then raise exception 'Write the skill and what you saw.'; end if;
  if v_day > private.centre_day(c.centre_id) then raise exception 'The date is in the future.'; end if;
  insert into public.milestones (centre_id, child_id, area, skill, status, evidence, observed_on, recorded_by)
  values (c.centre_id, p_child, p_area, btrim(p_skill), p_status, btrim(p_evidence), v_day, (private.me()).id) returning * into r;
  return r;
end $$;
create function public.remove_milestone(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.milestones where id = p_id and (private.manages(centre_id) or (private.sees(centre_id) and recorded_by = (private.me()).id));
  if not found then raise exception 'Only a manager, or the person who wrote it, can remove this.'; end if;
end $$;

create function public.raise_concern(p_child uuid, p_observation text) returns public.concerns
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  r public.concerns;
begin
  if btrim(coalesce(p_observation, '')) = '' then raise exception 'Write what you observed.'; end if;
  insert into public.concerns (centre_id, child_id, observation, raised_by) values (c.centre_id, p_child, btrim(p_observation), (private.me()).id) returning * into r;
  return r;
end $$;
create function public.settle_concern(p_id uuid, p_told_on date, p_next_step text) returns public.concerns
language plpgsql security definer set search_path = '' as $$
declare r public.concerns;
begin
  select * into r from public.concerns where id = p_id;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can do this.'; end if;
  if p_told_on is null or p_told_on > private.centre_day(r.centre_id) or btrim(coalesce(p_next_step, '')) = '' then
    raise exception 'Record when you spoke to the parent and what you agreed.';
  end if;
  update public.concerns set parent_told_on = p_told_on, next_step = btrim(p_next_step), settled_by = (private.me()).id where id = p_id returning * into r;
  return r;
end $$;

-- ── What parents can read and do ─────────────────────────────────────────

create function public.parent_home() returns jsonb
language sql stable security definer set search_path = '' as $$
  with mine as (select distinct on (child_id) * from private.my_contacts() order by child_id, sees_fees desc, id)
  select jsonb_build_object(
    'name', (select full_name from mine order by full_name limit 1),
    'children', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', coalesce(c.known_as, c.first_name) || ' ' || c.last_name, 'status', c.status, 'room', r.name, 'fees', k.sees_fees, 'photos', c.photo_consent,
        'centre', jsonb_build_object('id', ce.id, 'name', ce.name, 'phone', ce.phone, 'address', ce.address, 'timezone', ce.timezone, 'currency', ce.currency, 'phone_prefix', ce.phone_prefix),
        'unread', (select count(*) from public.messages m where m.contact_id = k.id and m.member_id is not null and m.read_at is null)) order by c.first_name)
      from mine k join public.children c on c.id = k.child_id join public.centres ce on ce.id = c.centre_id left join public.rooms r on r.id = c.room_id), '[]'),
    'notices', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'body', n.body, 'sent_at', n.sent_at, 'centre', ce.name) order by n.sent_at desc)
      from public.notices n join public.centres ce on ce.id = n.centre_id
      where n.removed_at is null and n.sent_at > now() - interval '30 days'
        and n.centre_id in (select c.centre_id from mine k join public.children c on c.id = k.child_id where c.status = 'enrolled')), '[]'))
$$;

-- Health observations and staff notes are left out: the centre calls about those, or puts them in the update.
create function public.parent_day(p_child uuid, p_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.my_contact(p_child);
  return jsonb_build_object(
    'update', (select jsonb_build_object('moment', u.moment, 'note', u.note, 'tomorrow', u.tomorrow, 'by', m.full_name, 'sent_at', u.sent_at)
      from public.daily_updates u join public.members m on m.id = u.sent_by where u.child_id = p_child and u.day = p_day),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('in', a.signed_in_at, 'out', a.signed_out_at, 'collected_by', a.collected_by_name) order by a.signed_in_at)
      from public.attendance a where a.child_id = p_child and a.day = p_day), '[]'),
    'absent', exists (select 1 from public.absences a where a.child_id = p_child and a.day = p_day),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'at', e.at, 'ended_at', e.ended_at, 'details', e.details - 'allergy_checked', 'note', e.note) order by e.at)
      from public.daily_entries e where e.child_id = p_child and e.day = p_day and e.voided_at is null and e.kind not in ('health', 'note')), '[]'),
    'doses', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'at', d.at, 'name', m.name, 'dose', d.dose, 'outcome', d.outcome) order by d.at)
      from public.medication_doses d join public.medications m on m.id = d.medication_id where d.child_id = p_child and d.day = p_day and d.voided_at is null), '[]'));
end $$;

create function private.photo_ok(p_photo uuid) returns boolean  -- hidden at once if any child in it loses consent
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.photo_children where photo_id = p_photo) and not exists (
    select 1 from public.photo_children pc join public.children c on c.id = pc.child_id where pc.photo_id = p_photo and not c.photo_consent)
$$;
create function public.parent_photos(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.my_contact(p_child);
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'day', p.day, 'caption', p.caption) order by p.added_at desc) from (
    select p.* from public.photos p join public.photo_children pc on pc.photo_id = p.id and pc.child_id = p_child
    where private.photo_ok(p.id) order by p.added_at desc limit 60) p), '[]');
end $$;

create function public.parent_milestones(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.my_contact(p_child);
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'area', m.area, 'skill', m.skill, 'status', m.status, 'evidence', m.evidence, 'observed_on', m.observed_on) order by m.observed_on desc, m.recorded_at desc)
    from public.milestones m where m.child_id = p_child and m.status <> 'not_yet'), '[]');
end $$;

create function public.parent_messages(p_child uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k public.child_contacts := private.my_contact(p_child);
begin
  update public.messages set read_at = now() where contact_id = k.id and member_id is not null and read_at is null;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.member_id is null, 'sender', m.sender_name, 'body', m.body, 'sent_at', m.sent_at) order by m.sent_at)
    from (select * from public.messages where contact_id = k.id order by sent_at desc limit 200) m), '[]');
end $$;
create function public.parent_send(p_child uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare k public.child_contacts := private.my_contact(p_child);
begin
  if (select count(*) from public.messages where contact_id = k.id and member_id is null and sent_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many messages in an hour. Please call the centre.';
  end if;
  insert into public.messages (centre_id, child_id, contact_id, sender_name, body)
  values (private.child_centre(p_child), p_child, k.id, k.full_name, btrim(p_body));
end $$;

create function public.parent_money(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  k public.child_contacts := private.my_contact(p_child);
  v_family uuid;
begin
  if not k.sees_fees then raise exception 'Ask the centre to switch on invoices for you.'; end if;
  select family_id into v_family from public.children where id = p_child;
  return jsonb_build_object(
    'name', (select name from public.families where id = v_family),
    'balance', coalesce((select sum(total) from public.invoices where family_id = v_family and voided_at is null), 0)
             - coalesce((select sum(amount) from public.payments where family_id = v_family and voided_at is null), 0),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'bill_to', i.bill_to, 'issued_on', i.issued_on, 'due_on', i.due_on, 'period_from', i.period_from,
        'period_to', i.period_to, 'lines', i.lines, 'total', i.total, 'paid', i.paid, 'pay_to', i.pay_to) order by i.created_at desc) from public.invoice_status i where i.family_id = v_family), '[]'),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'receipt', p.receipt, 'amount', p.amount, 'method', p.method, 'reference', p.reference, 'received_on', p.received_on) order by p.created_at desc)
      from public.payments p where p.family_id = v_family and p.voided_at is null), '[]'));
end $$;

-- ── Photo files ──────────────────────────────────────────────────────────

create function private.photo_visible(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.photos p where p.id::text || '.jpg' = p_name and (private.sees(p.centre_id)
    or (private.photo_ok(p.id) and exists (select 1 from public.photo_children pc join private.my_contacts() k on k.child_id = pc.child_id where pc.photo_id = p.id))))
$$;
create function private.photo_writable(p_name text, p_remove boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.photos p where p.id::text || '.jpg' = p_name
    and case when p_remove then private.may_remove_photo(p) else private.sees(p.centre_id) and p.added_by = (private.me()).id end)
$$;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('photos', 'photos', false, 2097152, '{image/jpeg}');
create policy "pikadon photos read" on storage.objects for select to authenticated using (bucket_id = 'photos' and private.photo_visible(name));
create policy "pikadon photos add" on storage.objects for insert to authenticated with check (bucket_id = 'photos' and private.photo_writable(name, false));
create policy "pikadon photos remove" on storage.objects for delete to authenticated using (bucket_id = 'photos' and private.photo_writable(name, true));

revoke execute on all functions in schema public, private from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function private.photo_visible(text), private.photo_writable(text, boolean) to authenticated;

commit;
