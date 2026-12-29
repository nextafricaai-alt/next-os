-- Pikadon: children's progress, reminders to parents, and quick spending records. Run once, after 007_premium.sql.
-- Reminders are worked out from what is already recorded, so nothing has to run on a timer.

begin;

-- ── Progress ─────────────────────────────────────────────────────────────

create table public.skills (                              -- what teachers look for. Each centre keeps its own list.
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  area text not null check (area in ('language', 'gross_motor', 'fine_motor', 'social', 'thinking')),
  name text not null check (btrim(name) <> ''),
  from_months int not null check (from_months >= 0),
  to_months int not null,
  active boolean not null default true,
  unique (centre_id, area, name, from_months),
  check (to_months > from_months)
);
alter table public.milestones add column skill_id uuid references public.skills(id);
create index milestones_skill_idx on public.milestones (skill_id);

create table public.goals (                               -- what teacher and parent work on together
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  area text not null check (area in ('language', 'gross_motor', 'fine_motor', 'social', 'thinking')),
  title text not null check (btrim(title) <> ''),
  home_tip text,
  target_on date not null,
  status text not null default 'open' check (status in ('open', 'met', 'stopped')),
  set_by uuid not null references public.members(id),
  set_at timestamptz not null default now(),
  closed_on date
);
create index goals_child_idx on public.goals (child_id);

create table public.progress_reports (                    -- a letter to the parent, with the figures as they were that day
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  title text not null check (btrim(title) <> ''),
  strengths text not null check (btrim(strengths) <> ''),
  next_steps text not null check (btrim(next_steps) <> ''),
  home_tip text,
  snapshot jsonb not null,
  sent_by uuid not null references public.members(id),
  sent_at timestamptz not null default now()
);
create index progress_reports_child_idx on public.progress_reports (child_id, sent_at desc);

-- ── Reminders ────────────────────────────────────────────────────────────

create table public.reminder_rules (                      -- only what the centre changed; the rest use the defaults below
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  kind text not null,
  enabled boolean not null,
  days int not null check (days between 0 and 60),
  unique (centre_id, kind)
);
create table public.parent_reminders (                    -- written by staff: a trip, a closing day, something to bring
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  room_id uuid references public.rooms(id),                -- both empty = every family
  child_id uuid references public.children(id),
  title text not null check (btrim(title) <> ''),
  body text not null check (btrim(body) <> ''),
  show_from date not null,
  due_on date not null,
  sent_by uuid not null references public.members(id),
  sent_at timestamptz not null default now(),
  cancelled_at timestamptz,
  check (due_on >= show_from),
  check (room_id is null or child_id is null)
);
create index parent_reminders_idx on public.parent_reminders (centre_id, due_on);
create table public.reminder_log (                        -- who has seen what, and who was messaged. Read through functions only.
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.children(id),
  contact_id uuid references public.child_contacts(id) on delete cascade,
  key text not null,
  seen_at timestamptz,
  messaged_at timestamptz,
  messaged_by uuid references public.members(id)
);
create unique index reminder_log_once on public.reminder_log (key, child_id, (coalesce(contact_id, '00000000-0000-0000-0000-000000000000'::uuid)));

do $$
declare t text;
begin
  foreach t in array array['skills', 'goals', 'progress_reports', 'reminder_rules', 'parent_reminders', 'reminder_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    if t = 'reminder_log' then continue; end if;
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', t || '_audit', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy read on public.%I for select to authenticated using (private.sees(centre_id))', t);
  end loop;
end $$;
create policy add on public.skills for insert to authenticated with check (private.manages(centre_id));
create policy edit on public.skills for update to authenticated using (private.manages(centre_id)) with check (private.manages(centre_id));
grant insert (centre_id, area, name, from_months, to_months), update (area, name, from_months, to_months, active) on public.skills to authenticated;

-- ── Progress: actions ────────────────────────────────────────────────────

-- A starting list of everyday skills. It helps teachers notice; it is not a medical test.
create function public.add_standard_skills(p_centre uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can change the skills list.'; end if;
  if exists (select 1 from public.skills where centre_id = p_centre) then raise exception 'There is already a list.'; end if;
  insert into public.skills (centre_id, area, name, from_months, to_months)
  select p_centre, s.area, s.name, s.a, s.b from (values
    ('language', 'Turns to a familiar voice', 0, 12), ('language', 'Babbles with different sounds', 0, 12), ('language', 'Responds to own name', 0, 12),
    ('gross_motor', 'Rolls over', 0, 12), ('gross_motor', 'Sits without help', 0, 12), ('gross_motor', 'Pulls up to stand', 0, 12),
    ('fine_motor', 'Reaches for a toy', 0, 12), ('fine_motor', 'Passes a toy from hand to hand', 0, 12), ('fine_motor', 'Picks up food with fingers', 0, 12),
    ('social', 'Smiles at people', 0, 12), ('social', 'Enjoys peekaboo', 0, 12), ('social', 'Knows familiar people', 0, 12),
    ('thinking', 'Looks for a toy that dropped', 0, 12), ('thinking', 'Explores toys by banging and shaking', 0, 12), ('thinking', 'Copies a simple action', 0, 12),
    ('language', 'Says a few words', 12, 24), ('language', 'Points to show or ask', 12, 24), ('language', 'Follows a simple request', 12, 24),
    ('gross_motor', 'Walks alone', 12, 24), ('gross_motor', 'Climbs onto a low chair', 12, 24), ('gross_motor', 'Kicks a ball', 12, 24),
    ('fine_motor', 'Stacks a few blocks', 12, 24), ('fine_motor', 'Uses a spoon', 12, 24), ('fine_motor', 'Scribbles', 12, 24),
    ('social', 'Shows a toy to someone', 12, 24), ('social', 'Plays beside other children', 12, 24), ('social', 'Seeks comfort when upset', 12, 24),
    ('thinking', 'Points to a body part when asked', 12, 24), ('thinking', 'Turns pages of a board book', 12, 24), ('thinking', 'Uses things the right way, such as a cup or brush', 12, 24),
    ('language', 'Joins two or more words', 24, 36), ('language', 'Names things in a book', 24, 36), ('language', 'Follows a two-step request', 24, 36),
    ('gross_motor', 'Runs without falling often', 24, 36), ('gross_motor', 'Jumps with both feet', 24, 36), ('gross_motor', 'Walks up stairs with little help', 24, 36),
    ('fine_motor', 'Turns lids and handles', 24, 36), ('fine_motor', 'Turns pages one at a time', 24, 36), ('fine_motor', 'Takes off loose clothes', 24, 36),
    ('social', 'Plays next to and sometimes with others', 24, 36), ('social', 'Notices when someone is sad', 24, 36), ('social', 'Settles after a parent leaves', 24, 36),
    ('thinking', 'Pretends in play', 24, 36), ('thinking', 'Sorts by colour or shape', 24, 36), ('thinking', 'Solves a simple problem', 24, 36),
    ('language', 'Talks so most people understand', 36, 48), ('language', 'Asks who, what, where or why', 36, 48), ('language', 'Sings or retells part of a story', 36, 48),
    ('gross_motor', 'Climbs and slides with confidence', 36, 48), ('gross_motor', 'Catches a large ball', 36, 48), ('gross_motor', 'Pedals or steers a ride-on', 36, 48),
    ('fine_motor', 'Draws a circle', 36, 48), ('fine_motor', 'Uses a fork', 36, 48), ('fine_motor', 'Threads large beads', 36, 48),
    ('social', 'Joins other children to play', 36, 48), ('social', 'Takes turns with some help', 36, 48), ('social', 'Puts on some clothes alone', 36, 48),
    ('thinking', 'Counts a few things', 36, 48), ('thinking', 'Names some colours', 36, 48), ('thinking', 'Plays make-believe with others', 36, 48),
    ('language', 'Tells a short story in order', 48, 72), ('language', 'Answers questions about a story', 48, 72), ('language', 'Hears rhymes', 48, 72),
    ('gross_motor', 'Hops on one foot', 48, 72), ('gross_motor', 'Skips or gallops', 48, 72), ('gross_motor', 'Throws and catches', 48, 72),
    ('fine_motor', 'Holds a pencil well', 48, 72), ('fine_motor', 'Cuts along a line', 48, 72), ('fine_motor', 'Writes some letters', 48, 72),
    ('social', 'Follows rules in a game', 48, 72), ('social', 'Does simple chores', 48, 72), ('social', 'Solves small quarrels with words', 48, 72),
    ('thinking', 'Counts to ten', 48, 72), ('thinking', 'Names some letters and numbers', 48, 72), ('thinking', 'Stays with one activity for several minutes', 48, 72)
  ) s(area, name, a, b);
end $$;

-- p_marks: {"skill id": "achieved" | "emerging" | "not_yet"}. Only what changed is written, so history stays readable.
create function public.record_check(p_child uuid, p_marks jsonb, p_note text default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  v_day date := private.centre_day(c.centre_id);
  s public.skills;
  x record;
  n int := 0;
begin
  if jsonb_typeof(p_marks) is distinct from 'object' or p_marks = '{}' then raise exception 'Mark at least one skill.'; end if;
  for x in select key, value from jsonb_each_text(p_marks) loop
    select * into s from public.skills where id = x.key::uuid and centre_id = c.centre_id;
    if s.id is null then raise exception 'That skill is not on this centre''s list.'; end if;
    if x.value is distinct from (select m.status from public.milestones m where m.child_id = p_child and m.skill_id = s.id order by m.observed_on desc, m.recorded_at desc limit 1) then
      insert into public.milestones (centre_id, child_id, skill_id, area, skill, status, evidence, observed_on, recorded_by)
      values (c.centre_id, p_child, s.id, s.area, s.name, x.value, coalesce(nullif(btrim(p_note), ''), 'Seen by the teacher during a progress check.'), v_day, (private.me()).id);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create function public.set_goal(p_child uuid, p_area text, p_title text, p_target date, p_home_tip text default null) returns public.goals
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  r public.goals;
begin
  if btrim(coalesce(p_title, '')) = '' then raise exception 'Write the goal.'; end if;
  if p_target is null or p_target <= private.centre_day(c.centre_id) then raise exception 'Choose a date in the future.'; end if;
  insert into public.goals (centre_id, child_id, area, title, home_tip, target_on, set_by)
  values (c.centre_id, p_child, p_area, btrim(p_title), nullif(btrim(p_home_tip), ''), p_target, (private.me()).id) returning * into r;
  return r;
end $$;
create function public.close_goal(p_id uuid, p_met boolean, p_seen text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.goals;
begin
  select * into g from public.goals where id = p_id for update;
  if g.id is null or not private.sees(g.centre_id) then raise exception 'You do not have access to this goal.'; end if;
  if g.status <> 'open' then raise exception 'This goal is already closed.'; end if;
  if p_met then perform public.record_milestone(g.child_id, g.area, g.title, 'achieved', p_seen); end if;
  update public.goals set status = case when p_met then 'met' else 'stopped' end, closed_on = private.centre_day(centre_id) where id = p_id;
end $$;

-- One child's picture: the skills for their age, goals, and new skills each month. A child is never ranked against others.
-- Parents are not shown "not yet": for them it reads the same as a skill nobody has looked at.
create function private.progress(p_child uuid, p_for_parent boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  with c as (select k.*, private.centre_day(k.centre_id) as today from public.children k where k.id = p_child),
  a as (select (extract(year from age(c.today, c.date_of_birth)) * 12 + extract(month from age(c.today, c.date_of_birth)))::int as months from c),
  mark as (select distinct on (m.skill_id) m.skill_id, m.status, m.observed_on from public.milestones m where m.child_id = p_child and m.skill_id is not null order by m.skill_id, m.observed_on desc, m.recorded_at desc),
  list as (select s.id, s.area, s.name, case when p_for_parent and k.status = 'not_yet' then null else k.status end as status,
      case when p_for_parent and k.status = 'not_yet' then null else k.observed_on end as observed_on
    from public.skills s join c on c.centre_id = s.centre_id cross join a left join mark k on k.skill_id = s.id
    where s.active and s.from_months <= a.months and s.to_months > a.months),
  firsts as (select min(observed_on) as day from public.milestones where child_id = p_child and status = 'achieved' group by coalesce(skill_id::text, lower(skill)))
  select jsonb_build_object(
    'months_old', (select months from a),
    'skills', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'area', area, 'name', name, 'status', status, 'day', observed_on) order by area, name) from list), '[]'),
    'goals', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'area', g.area, 'title', g.title, 'home_tip', g.home_tip, 'target_on', g.target_on, 'status', g.status, 'closed_on', g.closed_on) order by g.status = 'open' desc, g.target_on)
      from public.goals g, c where g.child_id = p_child and (g.status = 'open' or (g.status = 'met' and g.closed_on > c.today - 120))), '[]'),
    'months', (select jsonb_agg(jsonb_build_object('month', m::date, 'n', (select count(*) from firsts where firsts.day >= m and firsts.day < m + interval '1 month')) order by m)
      from c, generate_series(date_trunc('month', c.today) - interval '5 months', date_trunc('month', c.today), interval '1 month') m))
$$;
create function private.reports(p_child uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'strengths', r.strengths, 'next_steps', r.next_steps, 'home_tip', r.home_tip, 'snapshot', r.snapshot, 'by', m.full_name, 'sent_at', r.sent_at) order by r.sent_at desc), '[]')
  from public.progress_reports r join public.members m on m.id = r.sent_by where r.child_id = p_child
$$;
create function public.child_progress(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff(p_child);
  return private.progress(p_child, false) || jsonb_build_object('reports', private.reports(p_child));
end $$;
create function public.parent_progress(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.my_contact(p_child);
  return private.progress(p_child, true) || jsonb_build_object('reports', private.reports(p_child));
end $$;
create function public.send_report(p_child uuid, p_title text, p_strengths text, p_next_steps text, p_home_tip text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  v_id uuid;
begin
  if btrim(coalesce(p_title, '')) = '' or btrim(coalesce(p_strengths, '')) = '' or btrim(coalesce(p_next_steps, '')) = '' then raise exception 'Write a title, what is going well, and what comes next.'; end if;
  insert into public.progress_reports (centre_id, child_id, title, strengths, next_steps, home_tip, snapshot, sent_by)
  values (c.centre_id, p_child, btrim(p_title), btrim(p_strengths), btrim(p_next_steps), nullif(btrim(p_home_tip), ''), private.progress(p_child, true), (private.me()).id) returning id into v_id;
  return v_id;
end $$;

-- Every enrolled child on one page, so nobody is forgotten.
create function public.progress_overview(p_centre uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.sees(p_centre) then raise exception 'You do not have access to this centre.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(c.known_as, c.first_name) || ' ' || c.last_name, 'room_id', c.room_id, 'born', c.date_of_birth,
      'total', jsonb_array_length(p.x->'skills'), 'can', (select count(*) from jsonb_array_elements(p.x->'skills') s where s->>'status' = 'achieved'),
      'starting', (select count(*) from jsonb_array_elements(p.x->'skills') s where s->>'status' = 'emerging'),
      'goals', (select count(*) from public.goals g where g.child_id = c.id and g.status = 'open'),
      'goals_late', (select count(*) from public.goals g where g.child_id = c.id and g.status = 'open' and g.target_on < private.centre_day(p_centre)),
      'last_seen', (select max(observed_on) from public.milestones m where m.child_id = c.id),
      'last_report', (select max(private.centre_day(p_centre, sent_at)) from public.progress_reports r where r.child_id = c.id)) order by c.first_name, c.last_name)
    from public.children c cross join lateral (select private.progress(c.id, false) as x) p where c.centre_id = p_centre and c.status = 'enrolled'), '[]');
end $$;

-- ── Reminders ────────────────────────────────────────────────────────────

create function private.rules(p_centre uuid) returns table (kind text, enabled boolean, days int)
language sql stable security definer set search_path = '' as $$
  select d.kind, coalesce(r.enabled, true), coalesce(r.days, d.days)
  from (values ('fee_due', 3), ('fee_late', 1), ('booking', 1), ('medicine', 2), ('immunisation', 0), ('tomorrow', 0), ('report', 14)) d(kind, days)
  left join public.reminder_rules r on r.kind = d.kind and r.centre_id = p_centre
$$;

-- Everything a family should be reminded of today. The key changes when the reminder should be seen again.
create function private.due_reminders(p_centre uuid) returns table (child_id uuid, kind text, key text, title text, body text, day date, money boolean)
language sql stable security definer set search_path = '' as $$
  with ce as (select c.*, private.centre_day(c.id) as today from public.centres c where c.id = p_centre),
  kids as (select * from public.children where centre_id = p_centre and status = 'enrolled'),
  r as (select * from private.rules(p_centre) x where x.enabled),
  owed as (select i.*, i.total - i.paid as left_to_pay from public.invoice_status i where i.centre_id = p_centre and i.paid < i.total),
  late as (select o.family_id, sum(o.left_to_pay) as amount, min(o.due_on) as due_on, (array_agg(o.id order by o.due_on, o.number))[1] as first_id, (array_agg(o.pay_to order by o.due_on, o.number))[1] as pay_to,
      ce.today - min(o.due_on) as days, string_agg(o.number, ', ' order by o.due_on, o.number) as numbers
    from owed o, ce, r where r.kind = 'fee_late' and o.due_on <= ce.today - greatest(r.days, 1) group by o.family_id, ce.today)
  select c.id, 'fee_due', 'fee_due:' || o.id, 'Fees due ' || case when o.due_on = ce.today then 'today' else 'on ' || to_char(o.due_on, 'FMDD FMMonth') end,
      ce.currency || ' ' || to_char(o.left_to_pay, 'FM999,999,999,999') || ' for invoice ' || o.number || '.' || coalesce(' Pay by: ' || o.pay_to || '.', ''), o.due_on, true
    from owed o join public.children c on c.family_id = o.family_id cross join ce join r on r.kind = 'fee_due' where o.due_on between ce.today and ce.today + r.days
  union all select c.id, 'fee_late', 'fee_late:' || l.first_id || ':' || case when l.days >= 21 then 3 when l.days >= 10 then 2 when l.days >= 3 then 1 else 0 end, 'Fees are overdue',
      ce.currency || ' ' || to_char(l.amount, 'FM999,999,999,999') || ' was due on ' || to_char(l.due_on, 'FMDD FMMonth') || ' (' || l.numbers || ').' || coalesce(' Pay by: ' || l.pay_to || '.', '') || ' If things are hard right now, please talk to us.', l.due_on, true
    from late l join public.children c on c.family_id = l.family_id cross join ce
  union all select c.id, 'booking', 'booking:' || b.id, b.name || case b.day - ce.today when 0 then ' is today' when 1 then ' is tomorrow' else ' is on ' || to_char(b.day, 'FMDD FMMonth') end, coalesce(b.reply, 'We look forward to it.'), b.day, false
    from public.service_bookings b join kids c on c.id = b.child_id cross join ce join r on r.kind = 'booking' where b.status = 'confirmed' and b.day between ce.today and ce.today + r.days
  union all select c.id, 'medicine', 'medicine:' || m.id, 'Medicine permission ends ' || case when m.ends_on = ce.today then 'today' else 'on ' || to_char(m.ends_on, 'FMDD FMMonth') end,
      m.name || ' for ' || coalesce(c.known_as, c.first_name) || '. If it is still needed after that, please bring a new signed form.', m.ends_on, false
    from public.medications m join kids c on c.id = m.child_id cross join ce join r on r.kind = 'medicine' where m.stopped_at is null and m.ends_on between ce.today and ce.today + r.days
  union all select c.id, 'immunisation', 'immunisation:' || c.id, 'Please bring the immunisation card', 'We have not seen the card for ' || coalesce(c.known_as, c.first_name) || ' yet.', null, false
    from kids c join r on r.kind = 'immunisation' where not c.immunisation_seen
  union all select c.id, 'tomorrow', 'tomorrow:' || u.id || ':' || floor(extract(epoch from u.sent_at)), 'For ' || coalesce(c.known_as, c.first_name) || '''s next day', u.tomorrow, null, false
    from kids c cross join ce join r on r.kind = 'tomorrow' cross join lateral (select * from public.daily_updates d where d.child_id = c.id order by d.day desc limit 1) u
    where u.tomorrow is not null and u.day >= ce.today - 4 and not exists (select 1 from public.attendance t where t.child_id = c.id and t.day > u.day)
  union all select c.id, 'report', 'report:' || p.id, 'New progress report', p.title || ' for ' || coalesce(c.known_as, c.first_name) || ' is ready under Progress.', null, false
    from public.progress_reports p join kids c on c.id = p.child_id cross join ce join r on r.kind = 'report' where private.centre_day(p_centre, p.sent_at) > ce.today - greatest(r.days, 1)
  union all select c.id, 'custom', 'custom:' || n.id, n.title, n.body, n.due_on, false
    from public.parent_reminders n join kids c on (n.child_id is null or n.child_id = c.id) and (n.room_id is null or n.room_id = c.room_id) cross join ce
    where n.centre_id = p_centre and n.cancelled_at is null and ce.today between n.show_from and n.due_on
$$;

create function public.parent_reminders_now() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.seen, x.day nulls last, x.title), '[]') from (
    select distinct on (d.key) d.key, d.kind, d.title, d.body, d.day, c.id as child_id, coalesce(c.known_as, c.first_name) as child,
        exists (select 1 from public.reminder_log l join private.my_contacts() z on z.id = l.contact_id where l.key = d.key and l.seen_at is not null) as seen
      from (select distinct on (child_id) * from private.my_contacts() order by child_id, sees_fees desc, id) k join public.children c on c.id = k.child_id
        cross join lateral (select * from private.due_reminders(c.centre_id) q where q.child_id = c.id) d
      where not d.money or k.sees_fees order by d.key, c.first_name) x
$$;
create function public.parent_seen_reminder(p_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.reminder_log as l (child_id, contact_id, key, seen_at)
  select k.child_id, k.id, p_key, now() from private.my_contacts() k join public.children c on c.id = k.child_id
    where exists (select 1 from private.due_reminders(c.centre_id) d where d.child_id = c.id and d.key = p_key and (not d.money or k.sees_fees))
  on conflict (key, child_id, (coalesce(contact_id, '00000000-0000-0000-0000-000000000000'::uuid))) do update set seen_at = coalesce(l.seen_at, now());
  if not found then raise exception 'That reminder is no longer active.'; end if;
end $$;

-- Who each reminder is for. Money goes only to people allowed to see fees, or else to the number the bills go to. Staff who are not managers do not see money.
create function public.centre_reminders(p_centre uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.sees(p_centre) then raise exception 'You do not have access to this centre.'; end if;
  return coalesce((
    with due as (select d.*, coalesce(c.known_as, c.first_name) || ' ' || c.last_name as child, c.family_id from private.due_reminders(p_centre) d join public.children c on c.id = d.child_id where not d.money or private.manages(p_centre)),
    people as (
      select d.*, k.id as contact_id, k.full_name as person, k.phone, k.email, k.app_access from due d join public.child_contacts k on k.child_id = d.child_id and k.is_guardian and k.collection <> 'blocked' and (not d.money or k.sees_fees)
      union all select d.*, null, f.name, f.phone, null, false from due d join public.families f on f.id = d.family_id
        where d.money and not exists (select 1 from public.child_contacts k join public.children c on c.id = k.child_id where c.family_id = f.id and k.sees_fees and k.is_guardian and k.collection <> 'blocked'))
    select jsonb_agg(to_jsonb(x) - 'email' - 'family_id' order by x.day nulls last, x.title, x.child) from (
      select distinct on (p.key, coalesce(lower(p.email), p.phone, p.person)) p.*, l.seen_at, l.messaged_at, m.full_name as messaged_by
      from people p left join public.reminder_log l on l.key = p.key and l.child_id = p.child_id and l.contact_id is not distinct from p.contact_id left join public.members m on m.id = l.messaged_by
      order by p.key, coalesce(lower(p.email), p.phone, p.person), l.messaged_at desc nulls last, l.seen_at desc nulls last, p.child) x), '[]');
end $$;

-- Staff sent it by WhatsApp or SMS. Late fees also count on the family's reminder record in Money.
create function public.log_messaged(p_child uuid, p_contact uuid, p_key text, p_channel text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  d record;
  v_stage int;
begin
  select * into d from private.due_reminders(c.centre_id) x where x.child_id = p_child and x.key = p_key;
  if d.key is null then raise exception 'That reminder is no longer active.'; end if;
  if d.money and not private.manages(c.centre_id) then raise exception 'Only a manager can do this.'; end if;
  if p_channel is null or p_channel not in ('whatsapp', 'sms') then raise exception 'Choose WhatsApp or SMS.'; end if;
  if p_contact is not null and not exists (select 1 from public.child_contacts k where k.id = p_contact and k.child_id = p_child) then raise exception 'That person is not on this child''s file.'; end if;
  insert into public.reminder_log as l (child_id, contact_id, key, messaged_at, messaged_by) values (p_child, p_contact, p_key, now(), (private.me()).id)
  on conflict (key, child_id, (coalesce(contact_id, '00000000-0000-0000-0000-000000000000'::uuid))) do update set messaged_at = now(), messaged_by = excluded.messaged_by;
  if d.kind = 'fee_late' then
    v_stage := least(split_part(p_key, ':', 3)::int, 2);           -- at 21 days a manager still has to call
    if v_stage > 0 then perform public.log_reminder(split_part(p_key, ':', 2)::uuid, v_stage, p_channel, null); end if;
  end if;
end $$;

create function public.send_reminder(p_centre uuid, p_title text, p_body text, p_due date, p_show_from date default null, p_room uuid default null, p_child uuid default null) returns public.parent_reminders
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.centre_day(p_centre);
  r public.parent_reminders;
begin
  if not private.sees(p_centre) then raise exception 'You do not have access to this centre.'; end if;
  if p_child is null and not private.manages(p_centre) then raise exception 'Only a manager can remind a whole room or centre. Choose one child.'; end if;
  if p_child is not null and not exists (select 1 from public.children where id = p_child and centre_id = p_centre and status = 'enrolled') then raise exception 'That child is not enrolled here.'; end if;
  if p_room is not null and not exists (select 1 from public.rooms where id = p_room and centre_id = p_centre) then raise exception 'That room is not at this centre.'; end if;
  if btrim(coalesce(p_title, '')) = '' or btrim(coalesce(p_body, '')) = '' then raise exception 'Write a title and a message.'; end if;
  if p_due is null or p_due < v_today then raise exception 'Choose today or a later date.'; end if;
  if p_show_from > p_due then raise exception 'It must start showing on or before the day it is for.'; end if;
  insert into public.parent_reminders (centre_id, room_id, child_id, title, body, show_from, due_on, sent_by)
  values (p_centre, p_room, p_child, btrim(p_title), btrim(p_body), greatest(coalesce(p_show_from, v_today), v_today), p_due, (private.me()).id) returning * into r;
  return r;
end $$;
create function public.cancel_reminder(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.parent_reminders set cancelled_at = now() where id = p_id and cancelled_at is null and (private.manages(centre_id) or (private.sees(centre_id) and sent_by = (private.me()).id));
  if not found then raise exception 'Only a manager, or the person who wrote it, can cancel this.'; end if;
end $$;
create function public.reminder_settings(p_centre uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_agg(to_jsonb(r)) from private.rules(p_centre) r where private.sees(p_centre)
$$;
create function public.set_reminder_rule(p_centre uuid, p_kind text, p_enabled boolean, p_days int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can change this.'; end if;
  if not exists (select 1 from private.rules(p_centre) r where r.kind = p_kind) then raise exception 'There is no such reminder.'; end if;
  insert into public.reminder_rules (centre_id, kind, enabled, days) values (p_centre, p_kind, p_enabled, p_days)
  on conflict (centre_id, kind) do update set enabled = excluded.enabled, days = excluded.days;
end $$;

-- ── Spending an owner has already paid, such as rent or salaries ─────────

create function public.record_spending(p_centre uuid, p_category text, p_description text, p_amount bigint, p_paid_on date, p_receipt text) returns public.expenses
language plpgsql security definer set search_path = '' as $$
declare r public.expenses;
begin
  if not private.manages(p_centre) or (private.me()).role <> 'owner' then raise exception 'Only an owner can record spending without a request.'; end if;
  r := public.request_expense(p_centre, p_category, p_description, p_amount);
  perform public.decide_expense(r.id, true, 'Recorded by the owner');
  return public.pay_expense(r.id, p_amount, p_paid_on, p_receipt);
end $$;

-- Named one by one: a blanket grant would reopen what 006 closed.
revoke execute on all functions in schema private from public, anon;
do $$
declare f regprocedure;
begin
  for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and proname = any (array['add_standard_skills', 'record_check', 'set_goal', 'close_goal', 'child_progress', 'parent_progress', 'send_report', 'progress_overview',
      'parent_reminders_now', 'parent_seen_reminder', 'centre_reminders', 'log_messaged', 'send_reminder', 'cancel_reminder', 'reminder_settings', 'set_reminder_rule', 'record_spending']) loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
