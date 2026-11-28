-- =====================================================================
-- Public Health Inspector console + blockchain anchoring of the audit trail
--
--   1. Least privilege: inspectors (role 'phi') no longer read kitchen
--      tables directly (that included customer orders). They read only the
--      evidence below, through functions that check their assignment.
--   2. Inspections recorded by a PHI: immutable, and written into the
--      kitchen's audit hash chain, so they are anchored on the ledger too.
--   3. Inspector access log: every kitchen opened, chain verified or
--      inspection recorded; visible to the kitchen's operator and admins.
--   4. Inspector read functions (assigned kitchens only).
--   5. Anchoring service functions (service role only): pending chain heads,
--      chain status, and writing the Fabric receipt back.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kitchen tables: operators (their kitchens) and administrators only
-- ---------------------------------------------------------------------
create or replace function public.has_kitchen_access(p_kitchen uuid)
returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p
                  where p.id = auth.uid() and p.role = 'admin' and p.disabled_at is null)
      or exists (select 1 from public.user_kitchens uk
                   join public.profiles p on p.id = uk.user_id
                  where uk.user_id = auth.uid() and uk.kitchen_id = p_kitchen
                    and p.role = 'operator' and p.disabled_at is null);
$$;

-- The signed-in, active inspector (optionally: assigned to this kitchen).
create or replace function public.inspector_require(p_kitchen uuid default null)
returns uuid
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles p
                  where p.id = auth.uid() and p.role = 'phi' and p.disabled_at is null) then
    raise exception 'public health inspectors only' using errcode = 'insufficient_privilege';
  end if;
  if p_kitchen is not null and not exists (
       select 1 from public.user_kitchens uk where uk.user_id = auth.uid() and uk.kitchen_id = p_kitchen) then
    raise exception 'this kitchen is not assigned to you' using errcode = 'insufficient_privilege';
  end if;
  return auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Inspections (append-only; a correction is a new inspection)
-- ---------------------------------------------------------------------
create table public.inspections (
  id               uuid primary key default gen_random_uuid(),
  kitchen_id       uuid not null references public.kitchens (id) on delete restrict,
  inspector_id     uuid references public.profiles (id) on delete set null,
  inspector_name   text not null,               -- snapshot: stays readable if the account goes
  inspected_on     date not null,
  score            integer not null check (score between 0 and 100),
  grade            text not null check (grade in ('A', 'B', 'C', 'D')),
  findings         text not null check (char_length(findings) between 10 and 4000),
  actions_required text check (actions_required is null or char_length(actions_required) <= 4000),
  follow_up_on     date check (follow_up_on is null or follow_up_on > inspected_on),
  created_at       timestamptz not null default now()
);
create index inspections_kitchen_idx on public.inspections (kitchen_id, inspected_on desc, created_at desc);

alter table public.inspections enable row level security;
create policy inspections_select on public.inspections
  for select to authenticated using (public.has_kitchen_access(kitchen_id));
revoke all on public.inspections from anon;
revoke insert, update, delete, truncate on public.inspections from authenticated;

create or replace function public.inspections_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'inspection records cannot be changed or deleted (record a new inspection instead)';
end;
$$;
create trigger inspections_protect_trg
  before update or delete on public.inspections
  for each row execute function public.inspections_protect();

-- ---------------------------------------------------------------------
-- 3. Inspector access log (append-only)
-- ---------------------------------------------------------------------
create table public.inspector_access_log (
  id             bigint generated always as identity primary key,
  inspector_id   uuid references public.profiles (id) on delete set null,
  inspector_name text not null,
  kitchen_id     uuid not null references public.kitchens (id) on delete cascade,
  action         text not null check (action in ('kitchen.viewed', 'chain.verified', 'inspection.recorded')),
  created_at     timestamptz not null default now()
);
create index inspector_access_log_kitchen_idx on public.inspector_access_log (kitchen_id, created_at desc);

alter table public.inspector_access_log enable row level security;
create policy inspector_access_log_select on public.inspector_access_log
  for select to authenticated using (public.has_kitchen_access(kitchen_id));
revoke all on public.inspector_access_log from anon;
revoke insert, update, delete, truncate on public.inspector_access_log from authenticated;

create or replace function public.inspector_log_access(p_kitchen uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Opening the same kitchen again within 30 minutes is one visit.
  if p_action = 'kitchen.viewed' and exists (
       select 1 from public.inspector_access_log l
        where l.inspector_id = auth.uid() and l.kitchen_id = p_kitchen and l.action = p_action
          and l.created_at > now() - interval '30 minutes') then
    return;
  end if;
  insert into public.inspector_access_log (inspector_id, inspector_name, kitchen_id, action)
  select p.id, coalesce(p.full_name, u.email::text, 'Inspector'), p_kitchen, p_action
    from public.profiles p left join auth.users u on u.id = p.id
   where p.id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Inspector functions
-- ---------------------------------------------------------------------

-- The inspector's assigned kitchens with what they look at first.
create or replace function public.inspector_kitchens()
returns table (
  id uuid, code text, name text, location text, licence_number text, is_public boolean,
  rating_status text, grade text, rating numeric, last_score_at timestamptz,
  open_violations bigint, violations_30d bigint,
  last_inspected_on date, last_inspection_grade text, follow_up_on date,
  audit_records bigint, audit_pending bigint)
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  perform public.inspector_require();
  return query
  select k.id, k.code, k.name, k.location, k.licence_number, k.is_public,
         r.status, r.grade, r.rating, r.last_score_at,
         (select count(*) from public.violations v where v.kitchen_id = k.id and v.status <> 'resolved'),
         (select count(*) from public.violations v where v.kitchen_id = k.id and v.occurred_at > now() - interval '30 days'),
         li.inspected_on, li.grade, li.follow_up_on,
         (select count(*) from public.audit_records a where a.kitchen_id = k.id),
         (select count(*) from public.audit_records a where a.kitchen_id = k.id and a.status <> 'verified')
    from public.user_kitchens uk
    join public.kitchens k on k.id = uk.kitchen_id
    left join public.public_ratings r on r.kitchen_id = k.id
    left join lateral (
      select i.inspected_on, i.grade, i.follow_up_on from public.inspections i
       where i.kitchen_id = k.id order by i.inspected_on desc, i.created_at desc limit 1) li on true
   where uk.user_id = auth.uid()
   order by k.name;
end;
$$;

-- One kitchen's header; opening it is recorded in the access log.
create or replace function public.inspector_kitchen(p_kitchen uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  perform public.inspector_require(p_kitchen);
  perform public.inspector_log_access(p_kitchen, 'kitchen.viewed');
  select jsonb_build_object(
           'id', k.id, 'code', k.code, 'name', k.name, 'location', k.location, 'timezone', k.timezone,
           'licence_number', k.licence_number, 'contact_phone', k.contact_phone, 'is_public', k.is_public,
           'rating_status', r.status, 'grade', r.grade, 'rating', r.rating, 'coverage', r.coverage,
           'last_score_at', r.last_score_at,
           'devices', (select count(*) from public.devices d where d.kitchen_id = k.id),
           'devices_reporting', (select count(*) from public.devices d
                                  where d.kitchen_id = k.id and d.last_seen_at > now() - interval '10 minutes'))
    into v
    from public.kitchens k left join public.public_ratings r on r.kitchen_id = k.id
   where k.id = p_kitchen;
  return v;
end;
$$;

-- Daily hygiene averages (kitchen-local days) and violations per day.
create or replace function public.inspector_daily_scores(p_kitchen uuid, p_days integer default 30)
returns table (
  day date, overall_score numeric, personal_score numeric, food_prep_score numeric,
  environmental_score numeric, samples bigint, violations bigint)
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_tz    text;
  v_today date;
begin
  perform public.inspector_require(p_kitchen);
  if p_days is null or p_days < 7 or p_days > 365 then
    raise exception 'choose between 7 and 365 days' using errcode = 'invalid_parameter_value';
  end if;
  select k.timezone into v_tz from public.kitchens k where k.id = p_kitchen;
  v_today := (now() at time zone v_tz)::date;
  return query
  with days as (
    select d::date as day from generate_series(v_today - (p_days - 1), v_today, interval '1 day') d
  ), scores as (
    select (s.bucket at time zone v_tz)::date as day, s.overall_score, s.personal_score,
           s.food_prep_score, s.environmental_score, s.samples
      from public.hygiene_score_series(p_kitchen, ((v_today - (p_days - 1))::timestamp at time zone v_tz),
                                       now(), interval '1 day') s
  ), viol as (
    select (v.occurred_at at time zone v_tz)::date as day, count(*) as n
      from public.violations v
     where v.kitchen_id = p_kitchen and v.occurred_at >= ((v_today - (p_days - 1))::timestamp at time zone v_tz)
     group by 1
  )
  select d.day, s.overall_score, s.personal_score, s.food_prep_score, s.environmental_score,
         coalesce(s.samples, 0)::bigint, coalesce(vi.n, 0)::bigint
    from days d
    left join scores s on s.day = d.day
    left join viol vi on vi.day = d.day
   order by d.day;
end;
$$;

-- Violations with their workflow and whether their audit record is anchored.
create or replace function public.inspector_violations(p_kitchen uuid, p_limit integer default 200)
returns table (
  id uuid, occurred_at timestamptz, pillar text, source text, indicator text, title text,
  severity text, status text, score_impact numeric, sensor_value real, sensor_unit text,
  ai_confidence real, acknowledged_at timestamptz, resolved_at timestamptz,
  chain_seq bigint, anchor_status text, fabric_block bigint)
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  perform public.inspector_require(p_kitchen);
  return query
  select v.id, v.occurred_at, v.pillar::text, v.source::text, v.indicator, v.title,
         v.severity::text, v.status::text, v.score_impact, v.sensor_value, v.sensor_unit,
         v.ai_confidence, v.acknowledged_at, v.resolved_at,
         a.chain_seq, a.status::text, a.fabric_block
    from public.violations v
    left join public.audit_records a on a.violation_id = v.id and a.event_type = 'violation_created'
   where v.kitchen_id = p_kitchen
   order by v.occurred_at desc
   limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end;
$$;

-- Inspections of the kitchen (by any inspector), newest first, with anchoring.
create or replace function public.inspector_inspections(p_kitchen uuid)
returns table (
  id uuid, inspected_on date, score integer, grade text, findings text, actions_required text,
  follow_up_on date, inspector_name text, created_at timestamptz,
  chain_seq bigint, anchor_status text, fabric_block bigint)
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  perform public.inspector_require(p_kitchen);
  return query
  select i.id, i.inspected_on, i.score, i.grade, i.findings, i.actions_required, i.follow_up_on,
         i.inspector_name, i.created_at, a.chain_seq, a.status::text, a.fabric_block
    from public.inspections i
    left join public.audit_records a
      on a.kitchen_id = i.kitchen_id and a.event_type = 'phi_inspection_recorded'
     and a.event_payload ->> 'inspection_id' = i.id::text
   where i.kitchen_id = p_kitchen
   order by i.inspected_on desc, i.created_at desc;
end;
$$;

create or replace function public.inspector_record_inspection(
  p_kitchen uuid, p_inspected_on date, p_score integer, p_grade text,
  p_findings text, p_actions_required text default null, p_follow_up_on date default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inspector uuid := public.inspector_require(p_kitchen);
  v_name      text;
  v_today     date;
  v_id        uuid;
  v_findings  text := nullif(btrim(p_findings), '');
  v_actions   text := nullif(btrim(p_actions_required), '');
begin
  select (now() at time zone k.timezone)::date into v_today from public.kitchens k where k.id = p_kitchen;
  if p_inspected_on is null or p_inspected_on > v_today or p_inspected_on < v_today - 30 then
    raise exception 'the inspection date must be within the last 30 days' using errcode = 'check_violation';
  end if;
  if p_follow_up_on is not null and (p_follow_up_on <= p_inspected_on or p_follow_up_on > p_inspected_on + 365) then
    raise exception 'the follow-up date must be after the inspection and within a year' using errcode = 'check_violation';
  end if;
  select coalesce(p.full_name, u.email::text, 'Inspector') into v_name
    from public.profiles p left join auth.users u on u.id = p.id where p.id = v_inspector;

  insert into public.inspections (kitchen_id, inspector_id, inspector_name, inspected_on, score, grade,
                                  findings, actions_required, follow_up_on)
  values (p_kitchen, v_inspector, v_name, p_inspected_on, p_score, upper(p_grade),
          v_findings, v_actions, p_follow_up_on)
  returning id into v_id;

  -- Into the kitchen's hash chain, so the inspection is anchored like a violation.
  insert into public.audit_records (kitchen_id, event_type, event_payload)
  values (p_kitchen, 'phi_inspection_recorded', jsonb_build_object(
    'inspection_id', v_id, 'inspected_on', p_inspected_on, 'score', p_score, 'grade', upper(p_grade),
    'findings', v_findings, 'actions_required', v_actions, 'follow_up_on', p_follow_up_on,
    'inspector_id', v_inspector, 'inspector_name', v_name));

  perform public.inspector_log_access(p_kitchen, 'inspection.recorded');
  return v_id;
end;
$$;

-- Recomputes a kitchen's hash chain in the database (first broken record, if any).
create or replace function public.audit_chain_status(p_kitchen uuid)
returns table (records bigint, ok boolean, first_bad_seq bigint, reason text)
language sql stable
security definer
set search_path = ''
as $$
  with c as (select * from public.verify_audit_chain(p_kitchen))
  select (select count(*) from c),
         not exists (select 1 from c where not c.ok),
         (select c.chain_seq from c where not c.ok order by c.chain_seq limit 1),
         (select c.reason from c where not c.ok order by c.chain_seq limit 1);
$$;

-- Database side of the inspector's "Verify": chain check, anchoring summary,
-- and the stored hashes at the given positions (the console compares them
-- with the Health Authority's copy of the ledger).
create or replace function public.inspector_verify_chain(p_kitchen uuid, p_seqs bigint[] default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status record;
  v_result jsonb;
begin
  perform public.inspector_require(p_kitchen);
  select * into v_status from public.audit_chain_status(p_kitchen);
  perform public.inspector_log_access(p_kitchen, 'chain.verified');
  select jsonb_build_object(
    'records', v_status.records, 'chain_ok', v_status.ok,
    'first_bad_seq', v_status.first_bad_seq, 'reason', v_status.reason,
    'anchored', (select count(*) from public.audit_records a where a.kitchen_id = p_kitchen and a.status = 'verified'),
    'pending', (select count(*) from public.audit_records a where a.kitchen_id = p_kitchen and a.status = 'pending'),
    'failed', (select count(*) from public.audit_records a where a.kitchen_id = p_kitchen and a.status = 'failed'),
    'last_anchored_at', (select max(a.anchored_at) from public.audit_records a where a.kitchen_id = p_kitchen),
    'last_block', (select a.fabric_block from public.audit_records a
                    where a.kitchen_id = p_kitchen and a.status = 'verified' order by a.chain_seq desc limit 1),
    'hashes', coalesce((select jsonb_agg(jsonb_build_object('seq', a.chain_seq, 'hash', a.event_hash) order by a.chain_seq)
                          from public.audit_records a
                         where a.kitchen_id = p_kitchen and a.chain_seq = any (coalesce(p_seqs, '{}'))), '[]'::jsonb))
    into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Anchoring service (service role only)
-- ---------------------------------------------------------------------

-- The newest record of every kitchen that still has unanchored records.
create or replace function public.audit_anchor_candidates(p_limit integer default 200)
returns table (kitchen_id uuid, head_seq bigint, head_hash text, pending_count bigint)
language sql stable
security definer
set search_path = ''
as $$
  with p as (
    select a.kitchen_id, count(*) as n, max(a.chain_seq) as s
      from public.audit_records a where a.status = 'pending' group by a.kitchen_id)
  select p.kitchen_id, p.s, a.event_hash, p.n
    from p join public.audit_records a on a.kitchen_id = p.kitchen_id and a.chain_seq = p.s
   order by p.kitchen_id
   limit least(greatest(coalesce(p_limit, 200), 1), 200);
$$;

-- Writes the Fabric receipt to every pending record up to the anchored checkpoint.
create or replace function public.audit_mark_anchored(
  p_kitchen uuid, p_upto_seq bigint, p_tx_id text, p_block bigint, p_anchored_at timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if p_tx_id !~ '^[0-9a-f]{64}$' or p_block is null or p_block < 0 then
    raise exception 'invalid Fabric receipt' using errcode = 'check_violation';
  end if;
  update public.audit_records
     set status = 'verified', fabric_tx_id = p_tx_id, fabric_block = p_block, anchored_at = p_anchored_at
   where kitchen_id = p_kitchen and chain_seq <= p_upto_seq and status = 'pending';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Records that could not be anchored because the chain no longer verifies.
create or replace function public.audit_mark_failed(p_kitchen uuid, p_upto_seq bigint)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  update public.audit_records set status = 'failed'
   where kitchen_id = p_kitchen and chain_seq <= p_upto_seq and status = 'pending';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------
revoke execute on function public.inspector_require(uuid) from public, anon, authenticated;
revoke execute on function public.inspector_log_access(uuid, text) from public, anon, authenticated;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.inspector_kitchens()',
    'public.inspector_kitchen(uuid)',
    'public.inspector_daily_scores(uuid, integer)',
    'public.inspector_violations(uuid, integer)',
    'public.inspector_inspections(uuid)',
    'public.inspector_record_inspection(uuid, date, integer, text, text, text, date)',
    'public.inspector_verify_chain(uuid, bigint[])']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  foreach f in array array[
    'public.audit_chain_status(uuid)',
    'public.audit_anchor_candidates(integer)',
    'public.audit_mark_anchored(uuid, bigint, text, bigint, timestamptz)',
    'public.audit_mark_failed(uuid, bigint)']
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
