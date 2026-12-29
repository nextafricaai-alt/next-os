-- Pikadon, Phase 5: the owner's view. Run once, after 005_operations.sql.

begin;

create table public.compliance_items (                    -- licences, certificates, insurance
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  member_id uuid references public.members(id),           -- empty = belongs to the centre itself
  title text not null check (btrim(title) <> ''),
  reference text,
  expires_on date not null,
  renewal_filed_on date,
  active boolean not null default true
);
create index compliance_idx on public.compliance_items (centre_id, expires_on) where active;

create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres(id),
  month date not null check (extract(day from month) = 1),
  category text not null check (category in ('income', 'salaries', 'food', 'rent', 'materials', 'cleaning', 'maintenance', 'marketing', 'admin')),
  amount bigint not null check (amount >= 0),
  unique (centre_id, month, category)
);

create table public.fleet_links (                         -- lets NEXT OS read totals. Only a fingerprint of the key is kept.
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  key_hash text not null unique,
  created_by uuid not null references public.members(id),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

do $$
declare t text;
begin
  foreach t in array array['compliance_items', 'budgets', 'fleet_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
  foreach t in array array['compliance_items', 'budgets'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', t || '_audit', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy read on public.%I for select to authenticated using (private.manages(centre_id))', t);
  end loop;
end $$;
create policy add on public.compliance_items for insert to authenticated with check (private.manages(centre_id));
create policy edit on public.compliance_items for update to authenticated using (private.manages(centre_id)) with check (private.manages(centre_id));
grant insert (centre_id, member_id, title, reference, expires_on, renewal_filed_on), update (title, reference, expires_on, renewal_filed_on, active) on public.compliance_items to authenticated;
-- fleet_links has no policies: it is reached only through the functions below.

create function private.check_compliance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.member_id is not null and not private.works_at(new.member_id, new.centre_id) and tg_op = 'INSERT' then raise exception 'This person does not work at this centre.'; end if;
  if tg_op = 'UPDATE' and new.expires_on > old.expires_on then new.renewal_filed_on := null; end if;   -- renewed
  return new;
end $$;
create trigger compliance_check before insert or update on public.compliance_items for each row execute function private.check_compliance();

create function public.set_budget(p_centre uuid, p_month date, p_amounts jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.manages(p_centre) or (private.me()).role <> 'owner' then raise exception 'Only an owner can set the budget.'; end if;
  delete from public.budgets where centre_id = p_centre and month = date_trunc('month', p_month)::date;
  insert into public.budgets (centre_id, month, category, amount)
  select p_centre, date_trunc('month', p_month)::date, key, value::bigint from jsonb_each_text(p_amounts) where value <> '' and value::bigint > 0;
end $$;

-- ── Figures: totals only, never a name of a child, parent or member of staff ──

create function private.centre_figures(p_centre uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with ce as (select *, private.centre_day(id) as today from public.centres where id = p_centre),
  kids as (select * from public.children where centre_id = p_centre),
  inv as (select i.*, i.total - i.paid as owed from public.invoice_status i where i.centre_id = p_centre),
  here as (select a.child_id, a.day, bool_or(a.signed_out_at is null) as inside from public.attendance a, ce where a.centre_id = p_centre and a.day >= ce.today - 7 group by 1, 2),
  comp as (select expires_on - ce.today as left_days from public.compliance_items c, ce where c.centre_id = p_centre and c.active),
  daily as (select coalesce(sum(times), 0) as n from public.cleaning_tasks where centre_id = p_centre and active and every = 'day'),
  last_drill as (select k, (select max(day) from public.drills d where d.centre_id = p_centre and d.kind = k) as day, case k when 'fire' then 31 else 120 end as every from unnest(array['fire', 'lockdown', 'missing_child']) k)
  select jsonb_build_object(
    'id', ce.id, 'name', ce.name, 'currency', ce.currency, 'day', ce.today,
    'enrolled', (select count(*) from kids where status = 'enrolled'),
    'capacity', (select coalesce(sum(capacity), 0) from public.rooms where centre_id = p_centre and active),
    'waiting', (select count(*) from kids where status in ('enquiry', 'waitlist')),
    'expected_today', (select count(*) from kids where status = 'enrolled' and extract(isodow from ce.today)::int = any (attend_days) and start_date <= ce.today),
    'came_today', (select count(*) from here where day = ce.today),
    'inside_now', (select count(*) from here where day = ce.today and inside),
    'staff_on_duty', (select count(*) from public.time_entries where centre_id = p_centre and day = ce.today and clock_out is null),
    'received_month', (select coalesce(sum(amount), 0) from public.payments where centre_id = p_centre and voided_at is null and received_on >= date_trunc('month', ce.today)),
    'received_week', (select coalesce(sum(amount), 0) from public.payments where centre_id = p_centre and voided_at is null and received_on > ce.today - 7),
    'spent_month', (select coalesce(sum(amount), 0) from public.expenses where centre_id = p_centre and status = 'paid' and paid_on >= date_trunc('month', ce.today)),
    'owed', (select coalesce(sum(owed), 0) from inv), 'overdue', (select coalesce(sum(owed), 0) from inv where due_on < ce.today),
    'families_overdue_21', (select count(distinct family_id) from inv where owed > 0 and due_on <= ce.today - 21),
    'not_invoiced', (select coalesce(sum(amount), 0) from public.charges where centre_id = p_centre and invoice_id is null),
    'not_banked', (select coalesce(sum(amount), 0) from public.payments where centre_id = p_centre and voided_at is null and banked_at is null),
    'incidents_30', (select count(*) from public.incidents where centre_id = p_centre and occurred_at > now() - interval '30 days'),
    'serious_30', (select count(*) from public.incidents where centre_id = p_centre and occurred_at > now() - interval '30 days' and severity >= 3),
    'parents_not_told', (select count(*) from public.incidents where centre_id = p_centre and child_id is not null and parent_informed_at is null and closed_at is null and type <> 'safeguarding'),
    'doses_unsettled', (select count(*) from public.medication_doses where centre_id = p_centre and outcome = 'given' and voided_at is null and resolved_at is null and (witnessed_at is null or not witness_agrees)),
    'expired', (select count(*) from comp where left_days < 0), 'expiring_15', (select count(*) from comp where left_days between 0 and 15), 'expiring_60', (select count(*) from comp where left_days between 16 and 60),
    'documents', (select count(*) from comp),
    'updates_rate', (select round(100.0 * count(u.id) / nullif(count(*), 0)) from here h left join public.daily_updates u on u.child_id = h.child_id and u.day = h.day where h.day < ce.today),
    'cleaning_rate', (select round(100.0 * (select count(*) from public.cleaning_done d join public.cleaning_tasks t on t.id = d.task_id where t.centre_id = p_centre and t.active and t.every = 'day' and d.period in (select day from here where day < ce.today))
        / nullif(daily.n * (select count(distinct day) from here where day < ce.today), 0)) from daily),
    'drills_late', (select count(*) from last_drill where day is null or ce.today - day > every),
    'low_stock', (select count(*) from public.stock_items where centre_id = p_centre and active and quantity <= minimum),
    'open_repairs', (select count(*) from public.repairs where centre_id = p_centre and fixed_at is null),
    'spending_waiting', (select count(*) from public.expenses where centre_id = p_centre and status = 'requested'),
    'leave_waiting', (select count(*) from public.leave_requests where centre_id = p_centre and status = 'pending'),
    'unread_messages', (select count(*) from public.messages where centre_id = p_centre and member_id is null and read_at is null)
  ) from ce
$$;

create function public.owner_dashboard() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.centre_figures(c.id) order by c.name), '[]') from public.centres c where c.active and private.manages(c.id)
$$;

create function public.finance_report(p_centre uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month')::date;
begin
  if not private.manages(p_centre) then raise exception 'Only a manager can see this.'; end if;
  return jsonb_build_object(
    'received', (select coalesce(sum(amount), 0) from public.payments where centre_id = p_centre and voided_at is null and received_on >= v_from and received_on < v_to),
    'invoiced', (select coalesce(sum(total), 0) from public.invoices where centre_id = p_centre and voided_at is null and issued_on >= v_from and issued_on < v_to),
    'enrolled', (select count(*) from public.children where centre_id = p_centre and status = 'enrolled'),
    'earned', (select coalesce(jsonb_object_agg(kind, s), '{}') from (select kind, sum(amount) as s from public.charges where centre_id = p_centre and day >= v_from and day < v_to group by kind) x),
    'spent', (select coalesce(jsonb_object_agg(category, s), '{}') from (select category, sum(amount) as s from public.expenses where centre_id = p_centre and status = 'paid' and paid_on >= v_from and paid_on < v_to group by category) x),
    'budget', (select coalesce(jsonb_object_agg(category, amount), '{}') from public.budgets where centre_id = p_centre and month = v_from),
    'months', (select jsonb_agg(jsonb_build_object('month', m::date,
        'received', (select coalesce(sum(amount), 0) from public.payments where centre_id = p_centre and voided_at is null and received_on >= m and received_on < m + interval '1 month'),
        'spent', (select coalesce(sum(amount), 0) from public.expenses where centre_id = p_centre and status = 'paid' and paid_on >= m and paid_on < m + interval '1 month')) order by m)
      from generate_series(v_from - interval '5 months', v_from, interval '1 month') m));
end $$;

-- ── NEXT OS link ─────────────────────────────────────────────────────────

create function public.create_fleet_link() returns text
language plpgsql security definer set search_path = '' as $$
declare
  me public.members := private.me();
  v_key text := 'pk_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if me.id is null or me.role <> 'owner' then raise exception 'Only an owner can connect NEXT OS.'; end if;
  update public.fleet_links set revoked_at = now() where org_id = me.org_id and revoked_at is null;
  insert into public.fleet_links (org_id, key_hash, created_by) values (me.org_id, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), me.id);
  return v_key;
end $$;
create function public.fleet_link_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('created_at', created_at, 'last_used_at', last_used_at) from public.fleet_links where revoked_at is null and private.owns(org_id)
$$;
create function public.revoke_fleet_link() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (private.me()).role is distinct from 'owner' then raise exception 'Only an owner can disconnect NEXT OS.'; end if;
  update public.fleet_links set revoked_at = now() where org_id = (private.me()).org_id and revoked_at is null;
end $$;
create function public.fleet_summary(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  update public.fleet_links set last_used_at = now() where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') and revoked_at is null returning org_id into v_org;
  if v_org is null then raise exception 'This link is not active.'; end if;
  return (select coalesce(jsonb_agg(private.centre_figures(c.id) order by c.name), '[]') from public.centres c where c.active and c.org_id = v_org);
end $$;

revoke execute on all functions in schema public, private from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.fleet_summary(text) from authenticated;
grant execute on function public.fleet_summary(text) to anon;

commit;
