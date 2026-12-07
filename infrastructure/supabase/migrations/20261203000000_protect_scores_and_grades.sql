-- =====================================================================
-- Verified Kitchen — daily scores and grade changes on the audit chain
-- Migration: 20261203000000_protect_scores_and_grades.sql
--
-- What the public and the Public Health Inspector rely on, besides the
-- violations, are the daily hygiene scores (the PHI timeline) and the grade.
-- Both are now written into the kitchen's audit hash chain, which the
-- anchoring service anchors on the Fabric ledger like every other record:
--
--   * daily_score_closed   once a kitchen-local day is over (and an hour of
--                          grace for the last uploads), its daily figures are
--                          recorded: the same numbers the PHI timeline shows.
--   * daily_score_revised  if monitoring data for an already closed day arrives
--                          later (the edge service catching up after being
--                          offline), the new figures are recorded as a revision
--                          next to the previous ones, never silently.
--   * grade_changed        every change of the published grade or rating status.
--
-- Verification (inspector_verify_chain) recomputes each closed day from the
-- score tables and compares it with the figures on the chain, and compares the
-- grade history with the chain. Scores older than 7 days are rolled up into
-- hourly sums (evidence retention), which gives exactly the same daily figures,
-- so the purge never looks like tampering.
--
-- Sample (demo) kitchens are left out: their data is regenerated on purpose.
-- Raw sensor readings and detections are not anchored one by one (thousands a
-- day); the scores computed from them are.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Figures of one kitchen-local day (as the PHI timeline computes them)
-- ---------------------------------------------------------------------
create or replace function public.audit_score_day_figures(p_kitchen uuid, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz  text;
  v_fig jsonb;
begin
  select k.timezone into v_tz from public.kitchens k where k.id = p_kitchen;
  if v_tz is null then
    return null;
  end if;
  select jsonb_build_object(
           'overall', s.overall_score, 'personal', s.personal_score, 'food_prep', s.food_prep_score,
           'environmental', s.environmental_score, 'samples', s.samples)
    into v_fig
    from public.hygiene_score_series(p_kitchen, p_day::timestamp at time zone v_tz,
                                     (p_day + 1)::timestamp at time zone v_tz, interval '1 day') s
   limit 1;
  return v_fig;  -- null: no monitoring that day
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Which days are closed (bookkeeping only; the evidence is the chain)
-- ---------------------------------------------------------------------
create table public.audit_score_days (
  kitchen_id    uuid not null references public.kitchens (id) on delete cascade,
  day           date not null,                       -- kitchen-local day
  revision      integer not null default 1 check (revision >= 1),
  figures       jsonb not null,                      -- as last written to the chain
  audit_seq     bigint not null,                     -- chain_seq of that audit record
  revision_due  boolean not null default false,      -- late scores arrived since
  updated_at    timestamptz not null default now(),
  primary key (kitchen_id, day)
);
create index audit_score_days_due_idx on public.audit_score_days (kitchen_id) where revision_due;
alter table public.audit_score_days enable row level security;
revoke all on public.audit_score_days from anon, authenticated;
-- No policies: written only by the functions below (security definer).

-- Late scores for a closed day mark it for a recorded revision.
create or replace function public.audit_score_days_mark_late()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.audit_score_days d
     set revision_due = true
    from (select distinct n.kitchen_id, (n.computed_at at time zone k.timezone)::date as day
            from inserted n join public.kitchens k on k.id = n.kitchen_id) late
   where d.kitchen_id = late.kitchen_id and d.day = late.day and not d.revision_due;
  return null;
end;
$$;

create trigger hygiene_scores_mark_late_trg
  after insert on public.hygiene_scores
  referencing new table as inserted
  for each statement execute function public.audit_score_days_mark_late();

-- ---------------------------------------------------------------------
-- 3. Close finished days and record revisions (hourly, via pg_cron)
-- ---------------------------------------------------------------------
create or replace function public.audit_close_score_days(
  p_now timestamptz default now(), p_lookback_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k        record;
  d        record;
  v_last   date;
  v_first  date;
  v_fig    jsonb;
  v_seq    bigint;
  v_closed integer := 0;
  v_revised integer := 0;
begin
  if p_lookback_days is null or p_lookback_days < 1 or p_lookback_days > 400 then
    raise exception 'look back between 1 and 400 days' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtext('audit_close_score_days'));

  for k in select id, timezone from public.kitchens where not is_sample order by id loop
    -- A day is closed once the kitchen's local time is past 01:00 of the next day.
    v_last  := ((p_now - interval '1 hour') at time zone k.timezone)::date - 1;
    v_first := v_last - (p_lookback_days - 1);

    -- Late data for days already on the chain: record the new figures as a revision.
    for d in
      select s.day, s.revision, s.figures from public.audit_score_days s
       where s.kitchen_id = k.id and s.revision_due order by s.day
    loop
      v_fig := public.audit_score_day_figures(k.id, d.day);
      if v_fig is not null and v_fig is distinct from d.figures then
        insert into public.audit_records (kitchen_id, event_type, event_payload)
        values (k.id, 'daily_score_revised', jsonb_build_object(
                  'day', d.day, 'timezone', k.timezone, 'revision', d.revision + 1,
                  'reason', 'late_data', 'figures', v_fig, 'previous', d.figures))
        returning chain_seq into v_seq;
        update public.audit_score_days
           set revision = d.revision + 1, figures = v_fig, audit_seq = v_seq, revision_due = false, updated_at = now()
         where kitchen_id = k.id and day = d.day;
        v_revised := v_revised + 1;
      else
        update public.audit_score_days set revision_due = false, updated_at = now()
         where kitchen_id = k.id and day = d.day;
      end if;
    end loop;

    -- Closed days with monitoring data that are not on the chain yet, oldest first.
    for d in
      select x.day from (
        select (h.computed_at at time zone k.timezone)::date as day
          from public.hygiene_scores h
         where h.kitchen_id = k.id
           and h.computed_at >= v_first::timestamp at time zone k.timezone
           and h.computed_at <  (v_last + 1)::timestamp at time zone k.timezone
        union
        select (r.bucket at time zone k.timezone)::date
          from public.hygiene_scores_hourly r
         where r.kitchen_id = k.id
           and r.bucket >= v_first::timestamp at time zone k.timezone
           and r.bucket <  (v_last + 1)::timestamp at time zone k.timezone
      ) x
       where not exists (select 1 from public.audit_score_days s where s.kitchen_id = k.id and s.day = x.day)
       order by x.day
    loop
      v_fig := public.audit_score_day_figures(k.id, d.day);
      continue when v_fig is null;
      insert into public.audit_records (kitchen_id, event_type, event_payload)
      values (k.id, 'daily_score_closed', jsonb_build_object(
                'day', d.day, 'timezone', k.timezone, 'revision', 1, 'figures', v_fig))
      returning chain_seq into v_seq;
      insert into public.audit_score_days (kitchen_id, day, revision, figures, audit_seq)
      values (k.id, d.day, 1, v_fig, v_seq);
      v_closed := v_closed + 1;
    end loop;
  end loop;

  return jsonb_build_object('closed', v_closed, 'revised', v_revised);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Grade changes (rating_changes is written by public_ratings' trigger)
-- ---------------------------------------------------------------------
create or replace function public.rating_changes_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.kitchens k where k.id = new.kitchen_id and not k.is_sample) then
    insert into public.audit_records (kitchen_id, event_type, event_payload)
    values (new.kitchen_id, 'grade_changed', jsonb_build_object(
              'rating_change_id', new.id, 'changed_at', new.changed_at,
              'old_status', new.old_status, 'new_status', new.new_status,
              'old_grade', new.old_grade, 'new_grade', new.new_grade));
  end if;
  return null;
end;
$$;

create trigger rating_changes_audit_trg
  after insert on public.rating_changes
  for each row execute function public.rating_changes_audit();

-- The grade history so far joins the chain now (marked as recorded afterwards).
insert into public.audit_records (kitchen_id, event_type, event_payload)
select c.kitchen_id, 'grade_changed', jsonb_build_object(
         'rating_change_id', c.id, 'changed_at', c.changed_at,
         'old_status', c.old_status, 'new_status', c.new_status,
         'old_grade', c.old_grade, 'new_grade', c.new_grade, 'recorded_later', true)
  from public.rating_changes c
  join public.kitchens k on k.id = c.kitchen_id and not k.is_sample
 order by c.changed_at, c.id;

-- ---------------------------------------------------------------------
-- 5. Inspector timeline: whether each day is on the chain
--    (return type changes, so the function is dropped and recreated)
-- ---------------------------------------------------------------------
drop function public.inspector_daily_scores(uuid, integer);

create function public.inspector_daily_scores(p_kitchen uuid, p_days integer default 30)
returns table (
  day date, overall_score numeric, personal_score numeric, food_prep_score numeric,
  environmental_score numeric, samples bigint, violations bigint,
  ledger_status text, ledger_block bigint, revisions integer)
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
  ), locked as (
    -- The newest audit record of each closed day (closing or revision).
    select distinct on ((a.event_payload ->> 'day')::date)
           (a.event_payload ->> 'day')::date as day, a.status::text as status, a.fabric_block,
           (a.event_payload ->> 'revision')::int as revision
      from public.audit_records a
     where a.kitchen_id = p_kitchen and a.event_type in ('daily_score_closed', 'daily_score_revised')
       and (a.event_payload ->> 'day')::date >= v_today - (p_days - 1)
     order by (a.event_payload ->> 'day')::date, a.chain_seq desc
  )
  select d.day, s.overall_score, s.personal_score, s.food_prep_score, s.environmental_score,
         coalesce(s.samples, 0)::bigint, coalesce(vi.n, 0)::bigint,
         l.status, l.fabric_block, coalesce(l.revision, 0)
    from days d
    left join scores s on s.day = d.day
    left join viol vi on vi.day = d.day
    left join locked l on l.day = d.day
   order by d.day;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Verification: closed days and grade history against the chain
-- ---------------------------------------------------------------------
create or replace function public.audit_scores_report(p_kitchen uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days    jsonb;
  v_grades  jsonb;
begin
  with latest as (
    select distinct on ((a.event_payload ->> 'day')::date)
           (a.event_payload ->> 'day')::date as day, a.event_payload -> 'figures' as figures,
           (a.event_payload ->> 'revision')::int as revision
      from public.audit_records a
     where a.kitchen_id = p_kitchen and a.event_type in ('daily_score_closed', 'daily_score_revised')
     order by (a.event_payload ->> 'day')::date, a.chain_seq desc
  ), checked as (
    select l.day, l.figures, l.revision,
           public.audit_score_day_figures(p_kitchen, l.day) as now_figures,
           coalesce((select s.revision_due from public.audit_score_days s
                      where s.kitchen_id = p_kitchen and s.day = l.day), false) as due
      from latest l
  )
  select jsonb_build_object(
           'locked', count(*),
           'revised', count(*) filter (where c.revision > 1),
           'pending_revision', count(*) filter (where c.due and c.now_figures is distinct from c.figures),
           'changed', coalesce(jsonb_agg(jsonb_build_object('day', c.day, 'recorded', c.figures, 'now', c.now_figures)
                                         order by c.day)
                                filter (where not c.due and c.now_figures is distinct from c.figures), '[]'::jsonb))
    into v_days
    from checked c;

  with events as (
    select a.chain_seq, a.event_payload as p
      from public.audit_records a
     where a.kitchen_id = p_kitchen and a.event_type = 'grade_changed'
  ), problems as (
    -- Recorded on the chain, but missing or different in the grade history.
    select e.chain_seq as seq, (e.p ->> 'changed_at') as changed_at,
           case when c.id is null then 'removed from the grade history' else 'changed in the grade history' end as problem
      from events e
      left join public.rating_changes c on c.id = (e.p ->> 'rating_change_id')::bigint and c.kitchen_id = p_kitchen
     where c.id is null
        or c.old_status is distinct from e.p ->> 'old_status' or c.new_status is distinct from e.p ->> 'new_status'
        or c.old_grade is distinct from e.p ->> 'old_grade'   or c.new_grade is distinct from e.p ->> 'new_grade'
        or c.changed_at is distinct from (e.p ->> 'changed_at')::timestamptz
    union all
    -- In the grade history, but never recorded on the chain.
    select null, c.changed_at::text, 'not recorded on the audit chain'
      from public.rating_changes c
     where c.kitchen_id = p_kitchen
       and not exists (select 1 from events e where (e.p ->> 'rating_change_id')::bigint = c.id)
  ), last_event as (
    select e.p from events e order by e.chain_seq desc limit 1
  )
  select jsonb_build_object(
           'changes', (select count(*) from events),
           'problems', coalesce((select jsonb_agg(jsonb_build_object('seq', p.seq, 'changed_at', p.changed_at, 'problem', p.problem)
                                                  order by p.changed_at) from problems p), '[]'::jsonb),
           -- The published grade must be the one the last recorded change led to.
           'current_matches', (select (r.status = le.p ->> 'new_status' and r.grade is not distinct from le.p ->> 'new_grade')
                                 from last_event le
                                 left join public.public_ratings r on r.kitchen_id = p_kitchen))
    into v_grades;

  return jsonb_build_object('scores', v_days, 'grades', v_grades);
end;
$$;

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
    || public.audit_scores_report(p_kitchen)
    into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Privileges
-- ---------------------------------------------------------------------
revoke execute on function public.inspector_daily_scores(uuid, integer) from public, anon;
grant  execute on function public.inspector_daily_scores(uuid, integer) to authenticated;

revoke execute on function public.audit_score_days_mark_late() from public, anon, authenticated;
revoke execute on function public.rating_changes_audit() from public, anon, authenticated;
revoke execute on function public.audit_score_day_figures(uuid, date) from public, anon, authenticated;
revoke execute on function public.audit_scores_report(uuid) from public, anon, authenticated;
revoke execute on function public.audit_close_score_days(timestamptz, integer) from public, anon, authenticated;
grant  execute on function public.audit_close_score_days(timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------
-- 8. Schedule hourly (Supabase provides pg_cron; plain Postgres may not)
-- ---------------------------------------------------------------------
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule(
      'vk-audit-close-score-days',
      '7 * * * *',
      $cron$select public.audit_close_score_days()$cron$);
  else
    raise notice 'pg_cron not available: run "select public.audit_close_score_days();" hourly yourself';
  end if;
end;
$do$;
