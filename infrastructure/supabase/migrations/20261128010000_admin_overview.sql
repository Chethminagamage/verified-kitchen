-- =====================================================================
-- Admin overview: platform figures an administrator acts on, in one call.
--   * Customers and orders (usage)
--   * Hygiene across kitchens (grade distribution, rating changes)
--   * Whether the real kitchens' monitoring is sending data
-- Sample kitchens (codes demo-...) are counted apart from real ones.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. A history of public rating changes (grade or verification), for the
--    admin site and, later, inspectors. Written by the same trigger as the
--    customer alerts, for every change (not only the once-a-day alerts).
-- ---------------------------------------------------------------------
create table public.rating_changes (
  id          bigint generated always as identity primary key,
  kitchen_id  uuid not null references public.kitchens (id) on delete cascade,
  changed_at  timestamptz not null default now(),
  old_status  text not null,
  new_status  text not null,
  old_grade   text,
  new_grade   text
);
create index rating_changes_kitchen_idx on public.rating_changes (kitchen_id, changed_at desc);
create index rating_changes_time_idx on public.rating_changes (changed_at desc);
alter table public.rating_changes enable row level security;
create policy rating_changes_select on public.rating_changes
  for select to authenticated using (public.has_kitchen_access(kitchen_id));
revoke all on public.rating_changes from anon;
revoke insert, update, delete on public.rating_changes from authenticated;

create or replace function public.notify_rating_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kitchen public.kitchens%rowtype;
  v_day date;
begin
  if new.status = old.status and new.grade is not distinct from old.grade then
    return new;  -- the usual case: the score moved within the same grade
  end if;

  -- Every change is kept in the history.
  insert into public.rating_changes (kitchen_id, old_status, new_status, old_grade, new_grade)
  values (new.kitchen_id, old.status, new.status, old.grade, new.grade);

  select * into v_kitchen from public.kitchens where id = new.kitchen_id;
  if not found or not v_kitchen.is_public then
    return new;
  end if;
  if not exists (select 1 from public.rating_change_message(v_kitchen.name, old.status, old.grade, new.status, new.grade)) then
    return new;
  end if;

  -- At most one alert per kitchen per day, so a rating on a grade boundary cannot spam.
  v_day := (now() at time zone v_kitchen.timezone)::date;
  insert into public.rating_alert_log (kitchen_id, alert_day) values (new.kitchen_id, v_day)
  on conflict do nothing;
  if not found then
    return new;
  end if;

  insert into public.customer_notifications (user_id, kind, title, body, kitchen_id, order_id)
  select a.user_id, m.kind, m.title, m.body, new.kitchen_id, a.active_order_id
    from (
      select u.user_id,
             (select o.id from public.orders o
               where o.customer_id = u.user_id and o.kitchen_id = new.kitchen_id
                 and o.status in ('placed', 'accepted', 'preparing', 'on_the_way')
               order by o.placed_at desc limit 1) as active_order_id
        from (
          select f.customer_id as user_id from public.favourite_kitchens f where f.kitchen_id = new.kitchen_id
          union
          -- Orders of deleted accounts are kept without a customer (anonymised): skip them.
          select o.customer_id from public.orders o
           where o.kitchen_id = new.kitchen_id and o.customer_id is not null
             and o.placed_at > now() - interval '30 days'
        ) u
        left join public.notification_settings s on s.user_id = u.user_id
       where coalesce(s.hygiene_alerts, true)
    ) a
    left join public.orders ao on ao.id = a.active_order_id
    cross join lateral public.rating_change_message(
      v_kitchen.name, old.status, old.grade, new.status, new.grade,
      a.active_order_id is not null, ao.status) m;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. The overview figures (administrators only)
-- ---------------------------------------------------------------------
create or replace function public.admin_overview_stats(p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today timestamptz := date_trunc('day', p_now at time zone 'Asia/Colombo') at time zone 'Asia/Colombo';
  v_week  timestamptz := p_now - interval '7 days';
begin
  perform public.admin_require();
  return jsonb_build_object(
    'customers', (
      select jsonb_build_object(
        'total', count(*) filter (where p.disabled_at is null),
        'new_7d', count(*) filter (where p.created_at >= v_week))
        from public.profiles p where p.role = 'customer'),
    'orders', (
      select jsonb_build_object(
        'today', count(*) filter (where o.placed_at >= v_today),
        'last_7d', count(*) filter (where o.placed_at >= v_week),
        'cancelled_7d', count(*) filter (where o.placed_at >= v_week and o.status = 'cancelled'),
        'delivered_value_7d', coalesce(sum(o.total_lkr) filter (where o.status = 'delivered' and o.placed_at >= v_week), 0))
        from public.orders o),
    'busiest', coalesce((
      select jsonb_agg(b order by b.orders desc, b.name)
        from (select k.id as kitchen_id, k.name, count(*) as orders
                from public.orders o join public.kitchens k on k.id = o.kitchen_id
               where o.placed_at >= v_week
               group by k.id, k.name
               order by count(*) desc, k.name
               limit 3) b), '[]'::jsonb),
    'grades', (
      select jsonb_build_object(
        'A', count(*) filter (where r.grade = 'A'),
        'B', count(*) filter (where r.grade = 'B'),
        'C', count(*) filter (where r.grade = 'C'),
        'D', count(*) filter (where r.grade = 'D'),
        'pending', count(*) filter (where r.grade is null and r.status = 'pending'),
        'no_grade', count(*) filter (where r.grade is null and r.status = 'incomplete'),
        'not_verified', count(*) filter (where r.kitchen_id is null))
        from public.kitchens k left join public.public_ratings r on r.kitchen_id = k.id
       where k.is_public),
    'rating_changes', coalesce((
      select jsonb_agg(c order by c.changed_at desc)
        from (select rc.kitchen_id, k.name, rc.changed_at, rc.old_status, rc.new_status, rc.old_grade, rc.new_grade
                from public.rating_changes rc join public.kitchens k on k.id = rc.kitchen_id
               where rc.changed_at >= v_week
               order by rc.changed_at desc
               limit 8) c), '[]'::jsonb),
    -- Real kitchens with monitoring devices: when did their last hygiene score arrive?
    'monitoring', coalesce((
      select jsonb_agg(m order by m.name)
        from (select k.id as kitchen_id, k.name,
                     (select max(h.computed_at) from public.hygiene_scores h where h.kitchen_id = k.id) as last_score_at
                from public.kitchens k
               where k.code not like 'demo-%'
                 and exists (select 1 from public.devices d where d.kitchen_id = k.id)) m), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.admin_overview_stats(timestamptz) from public, anon;
grant execute on function public.admin_overview_stats(timestamptz) to authenticated;
