-- =====================================================================
-- Onboarding as on real platforms.
--   * Each kitchen records a contact number (platform staff only) and its
--     food business licence / PHI registration number. The licence number is
--     public, like the food-safety licence delivery apps show on a
--     restaurant's page, and is required before a kitchen goes live.
--   * An invitation that was never accepted can be cancelled cleanly.
--   * Sending an invitation email is recorded in the activity log.
-- =====================================================================

alter table public.kitchens
  add column contact_phone text
    constraint kitchens_contact_phone_format check (contact_phone is null or contact_phone ~ '^\+?[0-9 ]{9,16}$'),
  add column licence_number text
    constraint kitchens_licence_number_format
    check (licence_number is null or licence_number ~ '^[A-Z0-9][A-Z0-9 /-]{2,39}$');

comment on column public.kitchens.contact_phone is 'Business contact number, for the platform team (not shown to customers).';
comment on column public.kitchens.licence_number is
  'Food business licence or PHI registration number from the local authority; shown in the app.';

-- Same rules as the column checks, with readable messages.
create or replace function public.admin_check_business(p_contact_phone text, p_licence_number text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if nullif(trim(p_contact_phone), '') is not null and trim(p_contact_phone) !~ '^\+?[0-9 ]{9,16}$' then
    raise exception 'enter the contact number with 9 to 16 digits, for example 081 222 3344' using errcode = 'check_violation';
  end if;
  if nullif(trim(p_licence_number), '') is not null and upper(trim(p_licence_number)) !~ '^[A-Z0-9][A-Z0-9 /-]{2,39}$' then
    raise exception 'the licence number can use letters, digits, spaces, / and - (3 to 40 characters)' using errcode = 'check_violation';
  end if;
end;
$$;

revoke execute on function public.admin_check_business(text, text) from public, anon, authenticated;

-- New parameters: the old signatures are replaced, not overloaded.
drop function public.admin_create_kitchen(text, text, text, text, text, text, numeric, integer, time, time);
drop function public.admin_update_kitchen(uuid, text, text, text, text, text, text, numeric, integer, time, time);

create or replace function public.admin_create_kitchen(
  p_name text, p_location text, p_timezone text, p_cuisine text, p_description text,
  p_emoji text, p_delivery_fee_lkr numeric, p_prep_minutes integer, p_opens_at time, p_closes_at time,
  p_contact_phone text default null, p_licence_number text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := trim(p_name);
  v_code text;
  v_id   uuid;
begin
  perform public.admin_require();
  perform public.admin_check_listing(v_name, nullif(trim(p_location), ''), p_timezone, nullif(trim(p_cuisine), ''),
                                     nullif(trim(p_description), ''), nullif(trim(p_emoji), ''),
                                     p_delivery_fee_lkr, p_prep_minutes, p_opens_at, p_closes_at);
  perform public.admin_check_business(p_contact_phone, p_licence_number);
  if exists (select 1 from public.kitchens where lower(name) = lower(v_name)) then
    raise exception 'a kitchen with this name already exists' using errcode = 'unique_violation';
  end if;

  -- Codes are permanent: devices publish to MQTT topics vk/<code>/... .
  perform pg_advisory_xact_lock(hashtext('vk.kitchen_code'));
  select 'kitchen-' || lpad((coalesce(max(substring(code from '^kitchen-([0-9]+)$')::integer), 0) + 1)::text, 3, '0')
    into v_code from public.kitchens;

  insert into public.kitchens (code, name, location, timezone, cuisine, description, emoji,
                               delivery_fee_lkr, prep_minutes, opens_at, closes_at, is_public,
                               contact_phone, licence_number)
  values (v_code, v_name, nullif(trim(p_location), ''), p_timezone, nullif(trim(p_cuisine), ''),
          nullif(trim(p_description), ''), nullif(trim(p_emoji), ''),
          p_delivery_fee_lkr, p_prep_minutes, p_opens_at, p_closes_at, false,
          nullif(trim(p_contact_phone), ''), upper(nullif(trim(p_licence_number), '')))
  returning id into v_id;

  perform public.admin_log('kitchen.created', 'kitchen', v_id::text, v_name, jsonb_build_object('code', v_code));
  return v_id;
end;
$$;

create or replace function public.admin_update_kitchen(
  p_kitchen uuid, p_name text, p_location text, p_timezone text, p_cuisine text, p_description text,
  p_emoji text, p_delivery_fee_lkr numeric, p_prep_minutes integer, p_opens_at time, p_closes_at time,
  p_contact_phone text default null, p_licence_number text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     public.kitchens%rowtype;
  v_new     public.kitchens%rowtype;
  v_name    text := trim(p_name);
  v_changes jsonb;
begin
  perform public.admin_require();
  select * into v_old from public.kitchens where id = p_kitchen for update;
  if not found then
    raise exception 'kitchen not found' using errcode = 'no_data_found';
  end if;
  perform public.admin_check_listing(v_name, nullif(trim(p_location), ''), p_timezone, nullif(trim(p_cuisine), ''),
                                     nullif(trim(p_description), ''), nullif(trim(p_emoji), ''),
                                     p_delivery_fee_lkr, p_prep_minutes, p_opens_at, p_closes_at);
  perform public.admin_check_business(p_contact_phone, p_licence_number);
  if exists (select 1 from public.kitchens where lower(name) = lower(v_name) and id <> p_kitchen) then
    raise exception 'a kitchen with this name already exists' using errcode = 'unique_violation';
  end if;
  if v_old.is_public and (nullif(trim(p_cuisine), '') is null or nullif(trim(p_description), '') is null) then
    raise exception 'a live kitchen needs a cuisine and a description' using errcode = 'check_violation';
  end if;
  if v_old.is_public and v_old.licence_number is not null and nullif(trim(p_licence_number), '') is null then
    raise exception 'a live kitchen needs its food business licence number' using errcode = 'check_violation';
  end if;

  update public.kitchens
     set name = v_name, location = nullif(trim(p_location), ''), timezone = p_timezone,
         cuisine = nullif(trim(p_cuisine), ''), description = nullif(trim(p_description), ''),
         emoji = nullif(trim(p_emoji), ''), delivery_fee_lkr = p_delivery_fee_lkr,
         prep_minutes = p_prep_minutes, opens_at = p_opens_at, closes_at = p_closes_at,
         contact_phone = nullif(trim(p_contact_phone), ''),
         licence_number = upper(nullif(trim(p_licence_number), ''))
   where id = p_kitchen
  returning * into v_new;

  select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value))
    into v_changes
    from jsonb_each(to_jsonb(v_new)) n
    join jsonb_each(to_jsonb(v_old)) o using (key)
   where n.value is distinct from o.value;

  if v_changes is not null then
    perform public.admin_log('kitchen.updated', 'kitchen', p_kitchen::text, v_name, v_changes);
  end if;
end;
$$;

revoke execute on function public.admin_create_kitchen(text, text, text, text, text, text, numeric, integer, time, time, text, text) from public, anon;
revoke execute on function public.admin_update_kitchen(uuid, text, text, text, text, text, text, numeric, integer, time, time, text, text) from public, anon;
grant execute on function public.admin_create_kitchen(text, text, text, text, text, text, numeric, integer, time, time, text, text) to authenticated;
grant execute on function public.admin_update_kitchen(uuid, text, text, text, text, text, text, numeric, integer, time, time, text, text) to authenticated;

create or replace function public.kitchen_readiness(p_kitchen uuid)
returns table (item text, label text, ok boolean, blocking boolean, detail text)
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_kitchen public.kitchens%rowtype;
  v_ops     integer;
  v_env     integer;
  v_cam     integer;
  v_silent  integer;
  v_menu    integer;
begin
  perform public.admin_require();
  select * into v_kitchen from public.kitchens where id = p_kitchen;
  if not found then
    raise exception 'kitchen not found' using errcode = 'no_data_found';
  end if;

  select count(*) into v_ops
    from public.user_kitchens uk join public.profiles p on p.id = uk.user_id
   where uk.kitchen_id = p_kitchen and p.role = 'operator' and p.disabled_at is null;
  select count(*) filter (where d.type = 'env_node'),
         count(*) filter (where d.type = 'camera'),
         count(*) filter (where d.last_seen_at is null or d.last_seen_at < now() - interval '15 minutes')
    into v_env, v_cam, v_silent
    from public.devices d where d.kitchen_id = p_kitchen;
  select count(*) into v_menu from public.menu_items m where m.kitchen_id = p_kitchen and m.is_available;

  return query values
    ('listing', 'Listing details',
     coalesce(trim(v_kitchen.cuisine), '') <> '' and coalesce(trim(v_kitchen.description), '') <> '', true,
     'Cuisine and description are shown to customers.'),
    ('licence', 'Food business licence', v_kitchen.licence_number is not null, true,
     case when v_kitchen.licence_number is not null then 'Licence ' || v_kitchen.licence_number
          else 'Record the licence or PHI registration number from the local authority.' end),
    ('operator', 'Kitchen operator', v_ops > 0, true,
     case when v_ops > 0 then v_ops || ' active operator(s)' else 'Invite at least one operator to run the kitchen.' end),
    ('env_node', 'Environmental sensor', v_env > 0, true,
     case when v_env > 0 then v_env || ' registered' else 'Register the ESP32 sensor node.' end),
    ('camera', 'Hygiene camera', v_cam > 0, true,
     case when v_cam > 0 then v_cam || ' registered' else 'Register the AI camera.' end),
    ('menu', 'Menu', v_menu > 0, true,
     case when v_menu > 0 then v_menu || ' item(s) available' else 'Add at least one available menu item.' end),
    ('reporting', 'Devices reporting', v_env + v_cam > 0 and v_silent = 0, false,
     case when v_env + v_cam = 0 then 'No devices yet.'
          when v_silent = 0 then 'All devices reported in the last 15 minutes.'
          else v_silent || ' device(s) silent for over 15 minutes. The kitchen can go live, but its rating will stay pending until monitoring runs.' end);
end;
$$;

create or replace function public.admin_note_account_event(p_user uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.admin_require();
  if p_action not in ('account.setup_link_issued', 'account.reset_link_issued', 'account.login_ban_failed',
                      'account.invitation_emailed') then
    raise exception 'unknown account event' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.profiles where id = p_user and role in ('operator', 'phi', 'admin')) then
    raise exception 'staff account not found' using errcode = 'no_data_found';
  end if;
  perform public.admin_log(p_action, 'account', p_user::text,
                           (select u.email::text from auth.users u where u.id = p_user));
end;
$$;

-- An invitation that was never accepted: checked and logged here; the web
-- server then deletes the unused login (Supabase Auth admin API).
create or replace function public.admin_cancel_invitation(p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  perform public.admin_require();
  select u.email::text into v_email
    from auth.users u join public.profiles p on p.id = u.id
   where u.id = p_user and p.role in ('operator', 'phi', 'admin')
     and u.last_sign_in_at is null and u.email_confirmed_at is null;
  if v_email is null then
    raise exception 'only an invitation that was never accepted can be cancelled' using errcode = 'check_violation';
  end if;
  perform public.admin_log('account.invitation_cancelled', 'account', p_user::text, v_email);
  return v_email;
end;
$$;
revoke execute on function public.admin_cancel_invitation(uuid) from public, anon;
grant execute on function public.admin_cancel_invitation(uuid) to authenticated;

-- The app shows the licence number on the kitchen page (new column at the end).
create or replace view public.marketplace_kitchens as
select k.id,
       k.name,
       k.location,
       k.cuisine,
       k.description,
       k.emoji,
       k.delivery_fee_lkr,
       k.prep_minutes,
       k.opens_at,
       k.closes_at,
       k.timezone,
       public.is_open_at(k.opens_at, k.closes_at, k.timezone, now()) as is_open,
       coalesce(r.status, 'not_monitored')                          as rating_status,
       r.rating,
       r.grade,
       r.personal_score,
       r.food_prep_score,
       r.environmental_score,
       r.coverage,
       r.computed_at                                                as rating_updated_at,
       r.last_score_at,
       coalesce(r.last_score_at > now() - interval '10 minutes', false) as monitored_now,
       k.banner_path,
       k.licence_number
  from public.kitchens k
  left join public.public_ratings r on r.kitchen_id = k.id
 where k.is_public;
