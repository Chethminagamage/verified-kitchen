-- =====================================================================
-- Sample kitchens look like ordinary kitchens.
--
-- The sample listings (which show how the app works) were told apart by
-- their codes ("demo-..."), which then showed in the consoles. They now get
-- ordinary codes (kitchen-002, ...) and an internal flag instead. The flag
-- is never shown to customers: the app's marketplace view does not include it.
-- =====================================================================

alter table public.kitchens add column is_sample boolean not null default false;
comment on column public.kitchens.is_sample is
  'Sample listing used to demonstrate the app (no monitoring devices); counted apart on the admin overview.';

-- One-time: flag the existing sample listings and number them after the real kitchens.
with sample as (
  select id, row_number() over (order by created_at, code) as n
    from public.kitchens where code like 'demo-%'
), top as (
  select coalesce(max(substring(code from '^kitchen-(\d+)$')::int), 0) as n from public.kitchens
)
update public.kitchens k
   set is_sample = true,
       code = 'kitchen-' || lpad((top.n + sample.n)::text, 3, '0')
  from sample, top
 where k.id = sample.id;

-- The admin overview tells real kitchens apart by the flag, not the code.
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
               where not k.is_sample
                 and exists (select 1 from public.devices d where d.kitchen_id = k.id)) m), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.admin_overview_stats(timestamptz) from public, anon;
grant execute on function public.admin_overview_stats(timestamptz) to authenticated;
