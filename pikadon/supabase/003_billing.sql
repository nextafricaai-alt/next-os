-- Pikadon, Phase 2: get paid. Run once, after 002_medication.sql.
-- Money follows recorded time: signing a child out creates the charge. Nobody types billable hours.
-- Amounts are whole shillings.

begin;

alter table public.centres add column currency text not null default 'UGX' check (currency ~ '^[A-Z]{3}$');
alter table public.centres add column phone_prefix text not null default '256' check (phone_prefix ~ '^[0-9]{1,4}$');
grant update (currency, phone_prefix), insert (currency, phone_prefix) on public.centres to authenticated;

create table public.families (                            -- who the bill goes to
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  name text not null check (btrim(name) <> ''),
  phone text,
  email text,
  created_at timestamptz not null default now()
);
create index families_centre_idx on public.families (centre_id);
alter table public.children add column family_id uuid references public.families(id);
create index children_family_idx on public.children (family_id);

create table public.rate_cards (                          -- never edited: a new card replaces the old from its date
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  effective_from date not null,
  hourly_rate bigint not null check (hourly_rate >= 0),
  half_day_price bigint not null check (half_day_price >= 0),
  half_day_hours numeric(4, 2) not null check (half_day_hours > 0),
  full_day_price bigint not null check (full_day_price >= half_day_price),
  full_day_hours numeric(4, 2) not null,
  monthly_price bigint not null check (monthly_price >= 0),
  registration_fee bigint not null default 0 check (registration_fee >= 0),
  sibling_discount numeric(5, 2) not null default 0 check (sibling_discount between 0 and 100),
  grace_minutes int not null default 10 check (grace_minutes between 0 and 120),
  round_minutes int not null default 30 check (round_minutes between 1 and 240),
  late_grace_minutes int not null default 10 check (late_grace_minutes between 0 and 240),
  late_fee bigint not null default 0 check (late_fee >= 0),
  late_every_minutes int not null default 15 check (late_every_minutes between 1 and 240),
  due_days int not null default 7 check (due_days between 0 and 90),
  pay_to text,
  approved_by uuid not null references public.members(id),
  created_at timestamptz not null default now(),
  unique (centre_id, effective_from),
  check (full_day_hours > half_day_hours)
);

create table public.child_plans (
  child_id uuid not null references public.children(id),
  from_day date not null,
  plan text not null check (plan in ('hourly', 'half_day', 'full_day', 'monthly')),
  set_by uuid not null references public.members(id),
  set_at timestamptz not null default now(),
  id uuid not null default gen_random_uuid(),
  primary key (child_id, from_day)
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  centre_id uuid not null references public.centres(id),
  family_id uuid not null references public.families(id),
  bill_to text not null,
  issued_on date not null,
  due_on date not null,
  period_from date not null,
  period_to date not null,
  lines jsonb not null,
  total bigint not null check (total > 0),
  pay_to text,
  issued_by uuid not null references public.members(id),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.members(id),
  void_reason text
);
create index invoices_family_idx on public.invoices (family_id);
create index invoices_centre_idx on public.invoices (centre_id, issued_on desc);

create table public.charges (                             -- the hours ledger, plus extras
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  child_id uuid not null references public.children(id),
  day date not null,
  kind text not null check (kind in ('attendance', 'late', 'monthly', 'registration', 'extra', 'discount')),
  plan text,
  description text not null,
  minutes int,
  billable_minutes int,
  amount bigint not null,
  invoice_id uuid references public.invoices(id),
  created_by uuid references public.members(id),
  created_at timestamptz not null default now(),
  check (kind <> 'discount' or amount < 0),
  check (kind not in ('monthly', 'registration', 'extra') or amount >= 0)
);
create index charges_open_idx on public.charges (centre_id, day) where invoice_id is null;
create index charges_child_idx on public.charges (child_id, day);
create unique index charges_one_month on public.charges (child_id, day) where kind = 'monthly';

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  receipt text not null unique,
  centre_id uuid not null references public.centres(id),
  family_id uuid not null references public.families(id),
  amount bigint not null check (amount > 0 and amount <= 1000000000),
  method text not null check (method in ('cash', 'mobile_money', 'bank', 'card')),
  reference text,
  received_on date not null,
  received_by uuid not null references public.members(id),
  note text,
  created_at timestamptz not null default now(),
  banked_at timestamptz,
  banked_by uuid references public.members(id),
  bank_reference text,
  voided_at timestamptz,
  voided_by uuid references public.members(id),
  void_reason text,
  check (method = 'cash' or btrim(coalesce(reference, '')) <> ''),
  check (banked_by is distinct from received_by or banked_by is null)
);
create index payments_family_idx on public.payments (family_id);
create unique index payments_reference on public.payments (centre_id, method, lower(reference)) where voided_at is null and method <> 'cash';

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  family_id uuid not null references public.families(id),
  invoice_id uuid not null references public.invoices(id),
  stage int not null check (stage between 1 and 3),
  channel text not null check (channel in ('whatsapp', 'sms', 'call')),
  note text,
  sent_by uuid not null references public.members(id),
  sent_at timestamptz not null default now()
);
create index reminders_family_idx on public.reminders (family_id);

-- Payments settle the oldest invoice first.
create view public.invoice_status with (security_invoker = true) as
  select i.*, least(i.total, greatest(0, coalesce(p.paid, 0)
      - (sum(i.total) over (partition by i.family_id order by i.created_at, i.number rows unbounded preceding) - i.total)))::bigint as paid
  from public.invoices i
  left join (select family_id, sum(amount) as paid from public.payments where voided_at is null group by family_id) p on p.family_id = i.family_id
  where i.voided_at is null;

do $$
declare t text;
begin
  foreach t in array array['families', 'rate_cards', 'child_plans', 'invoices', 'charges', 'payments', 'reminders'] loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function private.audit()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
revoke all on public.invoice_status from anon, authenticated;
grant select on public.invoice_status to authenticated;

-- ── Families ─────────────────────────────────────────────────────────────

create function private.child_family() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k public.child_contacts;
begin
  if tg_op = 'UPDATE' and new.centre_id <> old.centre_id then new.family_id := null; end if;
  if new.family_id is not null and not exists (select 1 from public.families f where f.id = new.family_id and f.centre_id = new.centre_id) then
    raise exception 'That family belongs to another centre.';
  end if;
  if new.status = 'enrolled' and new.family_id is null then
    select * into k from public.child_contacts where child_id = new.id and is_guardian and collection <> 'blocked' order by full_name limit 1;
    if k.id is not null then
      insert into public.families (centre_id, name, phone, email) values (new.centre_id, k.full_name, k.phone, k.email) returning id into new.family_id;
    end if;
  end if;
  return new;
end $$;
create trigger children_family before insert or update on public.children
  for each row execute function private.child_family();
update public.children set status = status where status = 'enrolled' and family_id is null;

-- ── Pricing ──────────────────────────────────────────────────────────────

create function private.rate_card(p_centre uuid, p_day date) returns public.rate_cards
language sql stable security definer set search_path = '' as $$
  select r from public.rate_cards r where r.centre_id = p_centre and r.effective_from <= p_day order by r.effective_from desc limit 1
$$;
create function private.plan_on(p_child uuid, p_day date) returns text
language sql stable security definer set search_path = '' as $$
  select plan from public.child_plans where child_id = p_child and from_day <= p_day order by from_day desc limit 1
$$;
create function private.blocks(p_minutes numeric, p_block int) returns int
language sql immutable set search_path = '' as $$ select case when p_minutes <= 0 then 0 else ceil(p_minutes / p_block)::int end $$;

-- Works out one child's charges for one day from the register, then makes the ledger match.
-- Anything already on an invoice is never changed: the difference becomes a new line.
create function private.price_day(p_child uuid, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_centre uuid;
  ce public.centres;
  card public.rate_cards;
  v_plan text;
  v_minutes int;
  v_last timestamp;
  v_bill int := 0;
  v_amount bigint := 0;
  v_hours numeric;
  v_late bigint := 0;
  v_text text;
  v_done bigint;
  x record;
begin
  select centre_id, sum(extract(epoch from date_trunc('minute', signed_out_at) - date_trunc('minute', signed_in_at)) / 60)::int
    into v_centre, v_minutes from public.attendance
    where child_id = p_child and day = p_day and signed_out_at is not null group by centre_id limit 1;
  if v_centre is null then return; end if;
  select * into ce from public.centres where id = v_centre;
  card := private.rate_card(v_centre, p_day);
  v_plan := private.plan_on(p_child, p_day);
  if card.id is null or v_plan is null then return; end if;
  select max(signed_out_at at time zone ce.timezone) into v_last from public.attendance where child_id = p_child and day = p_day;

  if v_plan = 'hourly' then
    v_bill := private.blocks(v_minutes - card.grace_minutes, card.round_minutes) * card.round_minutes;
    v_amount := round(v_bill / 60.0 * card.hourly_rate);
    -- An hourly parent never pays more than the matching day price.
    v_amount := least(v_amount, case when v_minutes <= card.half_day_hours * 60 + card.grace_minutes then card.half_day_price else card.full_day_price end);
    v_text := 'Hourly care';
  elsif v_plan in ('half_day', 'full_day') then
    v_hours := case v_plan when 'half_day' then card.half_day_hours else card.full_day_hours end;
    v_bill := private.blocks(v_minutes - v_hours * 60 - card.grace_minutes, card.round_minutes) * card.round_minutes;
    v_amount := case v_plan when 'half_day' then card.half_day_price else card.full_day_price end + round(v_bill / 60.0 * card.hourly_rate);
    if v_plan = 'half_day' then v_amount := least(v_amount, greatest(card.full_day_price, card.half_day_price)); end if;
    v_text := case v_plan when 'half_day' then 'Half day' else 'Full day' end || case when v_bill > 0 then ' with extra time' else '' end;
  else
    v_text := 'Covered by monthly plan';
  end if;
  if v_last > p_day + ce.closes_at + card.late_grace_minutes * interval '1 minute' then
    v_late := private.blocks(extract(epoch from v_last - (p_day + ce.closes_at)) / 60, card.late_every_minutes) * card.late_fee;
  end if;

  delete from public.charges where child_id = p_child and day = p_day and kind in ('attendance', 'late') and invoice_id is null;
  for x in select * from (values ('attendance', v_amount, v_text), ('late', v_late, 'Late pickup')) as t(kind, amount, label) loop
    select sum(amount) into v_done from public.charges where child_id = p_child and day = p_day and kind = x.kind;
    if (v_done is null and (x.amount > 0 or x.kind = 'attendance')) or v_done <> x.amount then
      insert into public.charges (centre_id, child_id, day, kind, plan, description, minutes, billable_minutes, amount)
      values (v_centre, p_child, p_day, x.kind, v_plan, x.label || case when v_done is not null then ' (correction)' else '' end,
              case when x.kind = 'attendance' then v_minutes end, case when x.kind = 'attendance' then v_bill end, x.amount - coalesce(v_done, 0));
    end if;
  end loop;
end $$;

create function private.price_attendance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.signed_out_at is not null then perform private.price_day(new.child_id, new.day); end if;
  return null;
end $$;
create trigger attendance_price after insert or update of signed_in_at, signed_out_at on public.attendance
  for each row execute function private.price_attendance();

create function private.reprice(p_centre uuid, p_child uuid, p_from date) returns void
language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  for x in select distinct child_id, day from public.attendance where centre_id = p_centre and day >= p_from
      and signed_out_at is not null and (p_child is null or child_id = p_child) loop
    perform private.price_day(x.child_id, x.day);
  end loop;
end $$;

-- ── Actions ──────────────────────────────────────────────────────────────

create function public.set_rate_card(p_centre uuid, p_from date, p_card jsonb) returns public.rate_cards
language plpgsql security definer set search_path = '' as $$
declare r public.rate_cards;
begin
  if not exists (select 1 from public.centres c where c.id = p_centre and private.owns(c.org_id)) then
    raise exception 'Only an owner can change prices.';
  end if;
  if p_from is null then raise exception 'Choose the date the prices start.'; end if;
  if exists (select 1 from public.charges where centre_id = p_centre and day >= p_from and invoice_id is not null) then
    raise exception 'Some days from that date are already on an invoice. Choose a later start date.';
  end if;
  delete from public.rate_cards where centre_id = p_centre and effective_from = p_from;
  insert into public.rate_cards (centre_id, effective_from, hourly_rate, half_day_price, half_day_hours, full_day_price, full_day_hours,
      monthly_price, registration_fee, sibling_discount, grace_minutes, round_minutes, late_grace_minutes, late_fee, late_every_minutes,
      due_days, pay_to, approved_by)
  select p_centre, p_from, c.hourly_rate, c.half_day_price, c.half_day_hours, c.full_day_price, c.full_day_hours, c.monthly_price,
      coalesce(c.registration_fee, 0), coalesce(c.sibling_discount, 0), coalesce(c.grace_minutes, 0), c.round_minutes, coalesce(c.late_grace_minutes, 0),
      coalesce(c.late_fee, 0), c.late_every_minutes, coalesce(c.due_days, 0), nullif(btrim(c.pay_to), ''), (private.me()).id
  from jsonb_populate_record(null::public.rate_cards, p_card) c returning * into r;
  perform private.reprice(p_centre, null, p_from);
  return r;
end $$;

create function public.set_plan(p_child uuid, p_plan text, p_from date) returns public.child_plans
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  r public.child_plans;
begin
  if not private.manages(c.centre_id) then raise exception 'Only a manager can set a fee plan.'; end if;
  if p_from is null then raise exception 'Choose the date the plan starts.'; end if;
  if exists (select 1 from public.charges where child_id = p_child and day >= p_from and invoice_id is not null) then
    raise exception 'Some days from that date are already on an invoice. Choose a later start date.';
  end if;
  delete from public.child_plans where child_id = p_child and from_day >= p_from;
  delete from public.charges where child_id = p_child and kind = 'monthly' and day >= p_from and invoice_id is null;
  insert into public.child_plans (child_id, from_day, plan, set_by) values (p_child, p_from, p_plan, (private.me()).id) returning * into r;
  perform private.reprice(c.centre_id, p_child, p_from);
  return r;
end $$;

create function public.add_charge(p_child uuid, p_kind text, p_description text, p_amount bigint, p_day date default null)
returns public.charges
language plpgsql security definer set search_path = '' as $$
declare
  c public.children := private.require_staff(p_child);
  r public.charges;
begin
  if not private.manages(c.centre_id) then raise exception 'Only a manager can add a charge.'; end if;
  if p_kind not in ('registration', 'extra', 'discount') then raise exception 'Choose what this is for.'; end if;
  if p_kind = 'discount' and (private.me()).role <> 'owner' then raise exception 'Only an owner can give a discount.'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter an amount above zero.'; end if;
  if btrim(coalesce(p_description, '')) = '' then raise exception 'Describe the charge.'; end if;
  insert into public.charges (centre_id, child_id, day, kind, plan, description, amount, created_by)
  values (c.centre_id, p_child, coalesce(p_day, private.centre_day(c.centre_id)), p_kind, private.plan_on(p_child, private.centre_day(c.centre_id)),
          btrim(p_description), case when p_kind = 'discount' then -p_amount else p_amount end, (private.me()).id) returning * into r;
  return r;
end $$;

create function public.remove_charge(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.charges;
begin
  select * into r from public.charges where id = p_id for update;
  if r.id is null or not private.manages(r.centre_id) then raise exception 'Only a manager can remove a charge.'; end if;
  if r.invoice_id is not null then raise exception 'This is already on an invoice.'; end if;
  if r.kind in ('attendance', 'late') then raise exception 'This comes from the register. Correct the sign-in or sign-out time instead.'; end if;
  delete from public.charges where id = p_id;
end $$;

-- p_cycle: 'weekly' bills hourly children, 'monthly' bills everything. p_month adds that month for monthly plans, in advance.
create function public.issue_invoices(p_centre uuid, p_cycle text, p_up_to date, p_month date default null, p_family uuid default null)
returns setof public.invoices
language plpgsql security definer set search_path = '' as $$
declare
  ce public.centres;
  card public.rate_cards;
  v_today date := private.centre_day(p_centre);
  v_month date := date_trunc('month', p_month)::date;
  v_prefix text;
  f public.families;
  v_ids uuid[];
  v_lines jsonb;
  v_total bigint;
  r public.invoices;
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can issue invoices.'; end if;
  if p_cycle is null or p_cycle not in ('weekly', 'monthly') then raise exception 'Choose weekly or monthly.'; end if;
  if p_up_to is null or p_up_to > v_today then raise exception 'Bill up to today at the latest.'; end if;
  select * into ce from public.centres where id = p_centre;
  card := private.rate_card(p_centre, v_today);
  if card.id is null then raise exception 'Set the prices first, under Settings.'; end if;
  perform pg_advisory_xact_lock(hashtext('billing' || ce.code));

  if v_month is not null then
    if p_cycle <> 'monthly' then raise exception 'Monthly plans are billed in the monthly run.'; end if;
    if v_month not in (date_trunc('month', v_today)::date, (date_trunc('month', v_today) + interval '1 month')::date) then
      raise exception 'Bill this month or next month.';
    end if;
    insert into public.charges (centre_id, child_id, day, kind, plan, description, amount, created_by)
    select p_centre, c.id, v_month, 'monthly', 'monthly', 'Monthly care, ' || to_char(v_month, 'FMMonth YYYY'),
           coalesce((private.rate_card(p_centre, v_month)).monthly_price, card.monthly_price), (private.me()).id
    from public.children c
    where c.centre_id = p_centre and c.status = 'enrolled' and c.start_date < v_month + interval '1 month'
      and (p_family is null or c.family_id = p_family)
      and private.plan_on(c.id, greatest(v_month, c.start_date)) = 'monthly'
    on conflict (child_id, day) where kind = 'monthly' do nothing;
  end if;

  v_prefix := 'INV-' || ce.code || '-' || to_char(v_today, 'YYYYMM') || '-';
  for f in select * from public.families fa where fa.centre_id = p_centre and (p_family is null or fa.id = p_family) order by fa.name, fa.id loop
    select array_agg(ch.id) into v_ids from public.charges ch join public.children c on c.id = ch.child_id
      where c.family_id = f.id and ch.centre_id = p_centre and ch.invoice_id is null and (ch.day <= p_up_to or ch.kind = 'monthly')
        and (p_cycle = 'monthly' or coalesce(ch.plan, 'hourly') = 'hourly');
    if v_ids is null then continue; end if;
    with ch as (
      select coalesce(c.known_as, c.first_name) || ' ' || c.last_name as child, x.* from public.charges x
        join public.children c on c.id = x.child_id where x.id = any (v_ids)
    ), ranked as (
      select id, row_number() over (order by start_date, created_at, id) as n from public.children where family_id = f.id and status = 'enrolled'
    ), lines as (
      select child, 1 as o, description as label, count(distinct day) as days, sum(billable_minutes) filter (where plan = 'hourly') as mins, sum(amount) as amount
        from (select child_id, child, day, plan, billable_minutes, amount, replace(description, ' (correction)', '') as description from ch where kind = 'attendance') a
        group by child_id, child, description having sum(amount) <> 0
      union all select child, 2, description, null, null, amount from ch where kind = 'monthly'
      union all select child, 3, 'Late pickup', count(distinct day), null, sum(amount) from ch where kind = 'late' group by child_id, child having sum(amount) <> 0
      union all select child, 4, description, null, null, amount from ch where kind in ('registration', 'extra', 'discount')
      union all select ch.child, 5, 'Sibling discount, ' || trim(trailing '.' from trim(trailing '0' from card.sibling_discount::text)) || '%', null, null,
          -round(sum(ch.amount) * card.sibling_discount / 100)::bigint
        from ch join ranked on ranked.id = ch.child_id and ranked.n > 1 where ch.kind in ('attendance', 'monthly')
        group by ch.child_id, ch.child having round(sum(ch.amount) * card.sibling_discount / 100) <> 0
    )
    select jsonb_agg(jsonb_build_object('child', child, 'label', label, 'days', days, 'hours', round(mins / 60.0, 2), 'amount', amount) order by child, o, label),
           coalesce(sum(amount), 0) into v_lines, v_total from lines;
    if v_total <= 0 then continue; end if;                 -- a credit waits for the next bill
    insert into public.invoices (number, centre_id, family_id, bill_to, issued_on, due_on, period_from, period_to, lines, total, pay_to, issued_by)
    select v_prefix || lpad(((select count(*) from public.invoices where number like v_prefix || '%') + 1)::text, 3, '0'),
           p_centre, f.id, f.name, v_today, v_today + card.due_days, min(day), max(case when kind = 'monthly' then (day + interval '1 month - 1 day')::date else day end),
           v_lines, v_total, card.pay_to, (private.me()).id
      from public.charges where id = any (v_ids) returning * into r;
    update public.charges set invoice_id = r.id where id = any (v_ids);
    return next r;
  end loop;
end $$;

create function public.void_invoice(p_id uuid, p_reason text) returns public.invoices
language plpgsql security definer set search_path = '' as $$
declare r public.invoices;
begin
  select * into r from public.invoices where id = p_id for update;
  if r.id is null or not private.manages(r.centre_id) or (private.me()).role <> 'owner' then raise exception 'Only an owner can cancel an invoice.'; end if;
  if r.voided_at is not null then raise exception 'Already cancelled.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason.'; end if;
  if (select paid from public.invoice_status where id = p_id) > 0 then raise exception 'Money has been paid against this invoice.'; end if;
  update public.charges set invoice_id = null where invoice_id = p_id;
  update public.invoices set voided_at = now(), voided_by = (private.me()).id, void_reason = btrim(p_reason) where id = p_id returning * into r;
  return r;
end $$;

create function public.record_payment(p_family uuid, p_amount bigint, p_method text, p_reference text default null,
                                      p_received_on date default null, p_note text default null)
returns public.payments
language plpgsql security definer set search_path = '' as $$
declare
  f public.families;
  v_code text;
  v_today date;
  v_day date;
  v_prefix text;
  r public.payments;
begin
  select * into f from public.families where id = p_family;
  if f.id is null or not private.manages(f.centre_id) then raise exception 'Only a manager can record a payment.'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter an amount above zero.'; end if;
  if p_method <> 'cash' and btrim(coalesce(p_reference, '')) = '' then raise exception 'Enter the transaction number.'; end if;
  v_today := private.centre_day(f.centre_id);
  v_day := coalesce(p_received_on, v_today);
  if v_day > v_today then raise exception 'The payment date is in the future.'; end if;
  if p_method <> 'cash' and exists (select 1 from public.payments where centre_id = f.centre_id and method = p_method
      and lower(reference) = lower(btrim(p_reference)) and voided_at is null) then
    raise exception 'That transaction number is already recorded.';
  end if;
  select code into v_code from public.centres where id = f.centre_id;
  perform pg_advisory_xact_lock(hashtext('receipt' || v_code));
  v_prefix := 'RCT-' || v_code || '-' || to_char(v_today, 'YYYYMM') || '-';
  insert into public.payments (receipt, centre_id, family_id, amount, method, reference, received_on, received_by, note)
  values (v_prefix || lpad(((select count(*) from public.payments where receipt like v_prefix || '%') + 1)::text, 3, '0'),
          f.centre_id, f.id, p_amount, p_method, nullif(btrim(p_reference), ''), v_day, (private.me()).id, nullif(btrim(p_note), ''))
  returning * into r;
  return r;
end $$;

-- The person who took the money cannot be the one who confirms it reached the bank.
create function public.confirm_banked(p_ids uuid[], p_reference text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r public.payments;
  n int := 0;
begin
  if btrim(coalesce(p_reference, '')) = '' then raise exception 'Enter the bank slip or statement reference.'; end if;
  for r in select * from public.payments where id = any (p_ids) for update loop
    if not private.manages(r.centre_id) then raise exception 'Only a manager can confirm this.'; end if;
    if r.voided_at is not null or r.banked_at is not null then raise exception '% is already settled.', r.receipt; end if;
    if r.received_by = (private.me()).id then raise exception 'You received %. Someone else must confirm it was banked.', r.receipt; end if;
    update public.payments set banked_at = now(), banked_by = (private.me()).id, bank_reference = btrim(p_reference) where id = r.id;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Choose at least one payment.'; end if;
  return n;
end $$;

create function public.void_payment(p_id uuid, p_reason text) returns public.payments
language plpgsql security definer set search_path = '' as $$
declare r public.payments;
begin
  select * into r from public.payments where id = p_id for update;
  if r.id is null or not private.manages(r.centre_id) or (private.me()).role <> 'owner' then raise exception 'Only an owner can cancel a payment.'; end if;
  if r.voided_at is not null then raise exception 'Already cancelled.'; end if;
  if r.banked_at is not null then raise exception 'This money is confirmed as banked.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason.'; end if;
  update public.payments set voided_at = now(), voided_by = (private.me()).id, void_reason = btrim(p_reason) where id = p_id returning * into r;
  return r;
end $$;

create function public.log_reminder(p_invoice uuid, p_stage int, p_channel text, p_note text default null) returns public.reminders
language plpgsql security definer set search_path = '' as $$
declare
  i public.invoice_status;
  r public.reminders;
begin
  select * into i from public.invoice_status where id = p_invoice;
  if i.id is null or not private.manages(i.centre_id) then raise exception 'Only a manager can do this.'; end if;
  if i.paid >= i.total then raise exception 'This invoice is already paid.'; end if;
  if i.due_on >= private.centre_day(i.centre_id) then raise exception 'This invoice is not overdue.'; end if;
  insert into public.reminders (centre_id, family_id, invoice_id, stage, channel, note, sent_by)
  values (i.centre_id, i.family_id, i.id, p_stage, p_channel, nullif(btrim(p_note), ''), (private.me()).id) returning * into r;
  return r;
end $$;

-- ── Access: money is for managers and owners only ────────────────────────

create policy read on public.families for select to authenticated using (private.manages(centre_id));
create policy edit on public.families for update to authenticated using (private.manages(centre_id)) with check (private.manages(centre_id));
grant update (name, phone, email) on public.families to authenticated;
create policy read on public.rate_cards for select to authenticated using (private.manages(centre_id));
create policy read on public.child_plans for select to authenticated using (private.manages(private.child_centre(child_id)));
create policy read on public.invoices for select to authenticated using (private.manages(centre_id));
create policy read on public.charges for select to authenticated using (private.manages(centre_id));
create policy read on public.payments for select to authenticated using (private.manages(centre_id));
create policy read on public.reminders for select to authenticated using (private.manages(centre_id));

revoke execute on all functions in schema public, private from public, anon;
grant execute on all functions in schema public to authenticated;

commit;
