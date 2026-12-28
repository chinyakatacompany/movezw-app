-- Multi-account membership model.
-- Additive: profiles.role remains the legacy/default role for existing features.
-- Portal authorization is based on account_memberships, never on client metadata.

begin;

create table if not exists public.account_memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('customer', 'driver', 'fleet_owner')),
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create index if not exists account_memberships_role_user_idx
  on public.account_memberships(role, user_id);

alter table public.account_memberships enable row level security;

drop policy if exists account_memberships_read_own_or_admin on public.account_memberships;
create policy account_memberships_read_own_or_admin
  on public.account_memberships
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'admin'::public.user_role
        and not coalesce(p.is_suspended, false)
        and p.deleted_at is null
    )
  );

revoke all on public.account_memberships from public, anon, authenticated;
grant select on public.account_memberships to authenticated;
grant all on public.account_memberships to service_role;

-- Backfill the legacy primary role, plus independently evidenced driver and
-- fleet memberships. Never create an ordinary membership for an administrator.
insert into public.account_memberships(user_id, role)
select p.id, p.role::text
from public.profiles p
where p.role::text in ('customer', 'driver', 'fleet_owner')
on conflict (user_id, role) do nothing;

insert into public.account_memberships(user_id, role)
select distinct dp.user_id, 'driver'
from public.driver_profiles dp
join public.profiles p on p.id = dp.user_id
where p.role::text <> 'admin'
on conflict (user_id, role) do nothing;

insert into public.account_memberships(user_id, role)
select distinct r.customer_id, 'customer'
from public.transport_requests r
join public.profiles p on p.id = r.customer_id
where r.customer_id is not null and p.role::text <> 'admin'
on conflict (user_id, role) do nothing;

insert into public.account_memberships(user_id, role)
select distinct b.owner_id, 'fleet_owner'
from public.businesses b
join public.profiles p on p.id = b.owner_id
where p.role::text <> 'admin'
on conflict (user_id, role) do nothing;

-- Admin accounts are exclusive, even if a historical row was incorrectly
-- populated. Ordinary users cannot insert/update memberships directly.
delete from public.account_memberships m
using public.profiles p
where p.id = m.user_id and p.role::text = 'admin';

create or replace function public.has_account_role(p_user_id uuid, p_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select
    p_role = 'admin'
    and exists (
      select 1 from public.profiles p
      where p.id = p_user_id
        and p.role::text = 'admin'
        and not coalesce(p.is_suspended, false)
        and p.deleted_at is null
    )
    or p_role in ('customer', 'driver', 'fleet_owner')
    and exists (
      select 1 from public.account_memberships m
      join public.profiles p on p.id = m.user_id
      where m.user_id = p_user_id
        and m.role = p_role
        and p.role::text <> 'admin'
        and not coalesce(p.is_suspended, false)
        and p.deleted_at is null
    );
$function$;

revoke all on function public.has_account_role(uuid, text) from public, anon;
grant execute on function public.has_account_role(uuid, text) to authenticated, service_role;

create or replace function public.register_my_account_role(
  p_role text,
  p_phone text,
  p_full_name text,
  p_terms_accepted boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_email_confirmed_at timestamptz;
  v_phone text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
  v_full_name text := nullif(trim(coalesce(p_full_name, '')), '');
  v_profile public.profiles;
  v_already_registered boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_role is null or p_role not in ('customer', 'driver', 'fleet_owner') then
    raise exception 'Choose Customer, Driver, or Fleet Management.' using errcode = '22023';
  end if;

  if coalesce(p_terms_accepted, false) is not true then
    raise exception 'You must accept the MoveZW Terms of Service.' using errcode = '22023';
  end if;

  if v_phone is null or length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 9 then
    raise exception 'Enter a valid phone number.' using errcode = '22023';
  end if;

  if v_full_name is null or length(v_full_name) < 2 then
    raise exception 'Enter your full name.' using errcode = '22023';
  end if;

  select p.* into v_profile
  from public.profiles p
  where p.id = v_uid
  for update;

  if v_profile.id is null then
    raise exception 'Account profile not found. Sign in again.' using errcode = 'P0002';
  end if;

  if v_profile.role::text = 'admin' then
    raise exception 'Administrator accounts cannot add Customer, Driver, or Fleet Management memberships.' using errcode = '42501';
  end if;

  if v_profile.phone is not null
     and regexp_replace(v_profile.phone, '[^0-9]', '', 'g')
         <> regexp_replace(v_phone, '[^0-9]', '', 'g') then
    raise exception 'Use the phone number already linked to this MoveZW identity.' using errcode = '22023';
  end if;

  select u.email_confirmed_at into v_email_confirmed_at
  from auth.users u where u.id = v_uid;

  if p_role in ('driver', 'fleet_owner') and v_email_confirmed_at is null then
    raise exception 'Verify your email address before adding this account.' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.account_memberships m
    join public.profiles p on p.id = m.user_id
    where m.role = p_role
      and m.user_id <> v_uid
      and regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g')
          = regexp_replace(v_phone, '[^0-9]', '', 'g')
  ) then
    raise exception 'This phone number is already registered for the selected account type.' using errcode = '23505';
  end if;

  update public.profiles
  set phone = coalesce(nullif(phone, ''), v_phone),
      full_name = coalesce(nullif(full_name, ''), v_full_name),
      terms_accepted_at = coalesce(terms_accepted_at, now())
  where id = v_uid;

  select exists (
    select 1 from public.account_memberships
    where user_id = v_uid and role = p_role
  ) into v_already_registered;

  insert into public.account_memberships(user_id, role)
  values (v_uid, p_role)
  on conflict (user_id, role) do nothing;

  return jsonb_build_object(
    'success', true,
    'role', p_role,
    'already_registered', v_already_registered
  );
end;
$function$;

revoke all on function public.register_my_account_role(text, text, text, boolean) from public, anon;
grant execute on function public.register_my_account_role(text, text, text, boolean) to authenticated;

-- New Auth identities receive exactly the selected initial membership.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(new.raw_user_meta_data ->> 'role', 'customer');
begin
  if v_role not in ('customer', 'driver', 'fleet_owner') then
    v_role := 'customer';
  end if;

  insert into public.profiles(id, full_name, phone, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'phone', ''),
    v_role::public.user_role
  )
  on conflict (id) do nothing;

  insert into public.account_memberships(user_id, role)
  select new.id, v_role
  where not exists (
    select 1 from public.profiles p
    where p.id = new.id and p.role::text = 'admin'
  )
  on conflict (user_id, role) do nothing;

  return new;
end;
$function$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

create or replace function public.ensure_my_profile()
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_profile public.profiles;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select coalesce(u.raw_user_meta_data ->> 'role', 'customer')
    into v_role
  from auth.users u where u.id = v_uid;

  if v_role not in ('customer', 'driver', 'fleet_owner') then
    v_role := 'customer';
  end if;

  insert into public.profiles(id, full_name, phone, role)
  select u.id,
         coalesce(u.raw_user_meta_data ->> 'full_name', ''),
         nullif(u.raw_user_meta_data ->> 'phone', ''),
         v_role::public.user_role
  from auth.users u
  where u.id = v_uid
  on conflict (id) do nothing;

  select p.* into v_profile from public.profiles p where p.id = v_uid;

  if v_profile.id is null then
    raise exception 'Unable to create account profile';
  end if;

  if v_profile.role::text <> 'admin' then
    insert into public.account_memberships(user_id, role)
    values (v_uid, v_role)
    on conflict (user_id, role) do nothing;
  end if;

  return v_profile;
end;
$function$;

revoke all on function public.ensure_my_profile() from public, anon;
grant execute on function public.ensure_my_profile() to authenticated;

-- Keep Fleet Management ownership checks aligned with the new membership
-- source. The existing owner_id checks and approval-status protections remain.
create or replace function public.enforce_fleet_business_approval()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if not public.has_account_role(auth.uid(), 'fleet_owner') then
    raise exception 'Only Fleet Management account holders may manage fleet applications.'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.owner_id is distinct from auth.uid() then
      raise exception 'A fleet application must belong to the signed-in owner.'
        using errcode = '42501';
    end if;
    new.status := 'pending';
  else
    if old.owner_id is distinct from auth.uid()
       or new.owner_id is distinct from old.owner_id then
      raise exception 'You may only update your own fleet application.'
        using errcode = '42501';
    end if;
    if new.status is distinct from old.status
       or new.reviewed_by_id is distinct from old.reviewed_by_id
       or new.reviewed_at is distinct from old.reviewed_at then
      raise exception 'Only a MoveZW administrator may review fleet applications.'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$function$;

-- Phone uniqueness is scoped to the selected account type, not to the
-- person's entire identity, so one person can hold different memberships.
create or replace function public.fn_phone_has_account(p_phone text, p_role public.user_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.account_memberships m
    join public.profiles p on p.id = m.user_id
    where m.role = p_role::text
      and regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') <> ''
      and regexp_replace(p.phone, '[^0-9]', '', 'g')
          = regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')
  );
$function$;

revoke all on function public.fn_phone_has_account(text, public.user_role) from public, anon;
grant execute on function public.fn_phone_has_account(text, public.user_role) to anon, authenticated;

-- Enforce portal membership at the existing write boundaries. This does not
-- loosen any of the existing ownership, job-status, wallet, or admin checks.
drop policy if exists driver_profiles_insert on public.driver_profiles;
create policy driver_profiles_insert on public.driver_profiles
  for insert to public
  with check (
    user_id = (select auth.uid())
    and public.has_account_role((select auth.uid()), 'driver')
  );

drop policy if exists driver_profiles_update on public.driver_profiles;
create policy driver_profiles_update on public.driver_profiles
  for update to public
  using (
    (user_id = (select auth.uid())
      and public.has_account_role((select auth.uid()), 'driver'))
    or public.is_admin()
  )
  with check (
    (user_id = (select auth.uid())
      and public.has_account_role((select auth.uid()), 'driver'))
    or public.is_admin()
  );

drop policy if exists requests_insert on public.transport_requests;
create policy requests_insert on public.transport_requests
  for insert to public
  with check (
    customer_id = (select auth.uid())
    and public.has_account_role((select auth.uid()), 'customer')
  );

drop policy if exists requests_update on public.transport_requests;
create policy requests_update on public.transport_requests
  for update to public
  using (
    (customer_id = (select auth.uid())
      and public.has_account_role((select auth.uid()), 'customer'))
    or (accepted_driver_id = (select auth.uid())
      and public.has_account_role((select auth.uid()), 'driver'))
    or public.is_admin()
  )
  with check (
    (customer_id = (select auth.uid())
      and public.has_account_role((select auth.uid()), 'customer'))
    or (accepted_driver_id = (select auth.uid())
      and public.has_account_role((select auth.uid()), 'driver'))
    or public.is_admin()
  );

drop policy if exists offers_insert on public.offers;
create policy offers_insert on public.offers
  for insert to public
  with check (
    driver_id = (select auth.uid())
    and public.has_account_role((select auth.uid()), 'driver')
    and exists (
      select 1 from public.transport_requests r
      where r.id = offers.request_id and r.status = 'open'::public.request_status
    )
    and exists (
      select 1 from public.driver_profiles dp
      where dp.user_id = (select auth.uid())
        and dp.availability_status is distinct from 'offline'::public.availability_status
    )
    and (
      coalesce((select cfg.wallet_paused from public.commission_config cfg limit 1), false)
      or coalesce((select w.balance from public.wallets w where w.user_id = (select auth.uid())), 0)
        >= coalesce((select cfg.low_balance_threshold from public.commission_config cfg limit 1), 5)
    )
  );

drop policy if exists offers_update on public.offers;
create policy offers_update on public.offers
  for update to public
  using (
    (driver_id = (select auth.uid())
      and public.has_account_role((select auth.uid()), 'driver'))
    or (
      exists (
        select 1 from public.transport_requests r
        where r.id = offers.request_id
          and r.customer_id = (select auth.uid())
      )
      and public.has_account_role((select auth.uid()), 'customer')
    )
    or public.is_admin()
  )
  with check (
    (driver_id = (select auth.uid())
      and public.has_account_role((select auth.uid()), 'driver'))
    or (
      exists (
        select 1 from public.transport_requests r
        where r.id = offers.request_id
          and r.customer_id = (select auth.uid())
      )
      and public.has_account_role((select auth.uid()), 'customer')
    )
    or public.is_admin()
  );

-- Driver-only data actions must recognise a driver membership, not require
-- the legacy primary role to be 'driver'.
drop policy if exists record_own_view on public.driver_job_views;
create policy record_own_view on public.driver_job_views
  for insert to authenticated
  with check (
    driver_id = (select auth.uid())
    and public.has_account_role((select auth.uid()), 'driver')
    and exists (
      select 1 from public.transport_requests r
      where r.id = driver_job_views.request_id
    )
  );

-- Customer/driver group-call recipients must hold the selected membership.
create or replace function public.start_admin_group(p_users uuid[], p_audience text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_room_id uuid;
  v_recipients uuid[];
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role::text = 'admin'
      and not coalesce(p.is_suspended, false) and p.deleted_at is null
  ) then
    raise exception 'Active administrator required';
  end if;

  select array_agg(distinct x) into v_recipients from unnest(p_users) x;
  if coalesce(cardinality(v_recipients), 0) not between 1 and 5
     or p_audience not in ('driver', 'customer') then
    raise exception 'Choose one to five drivers or customers';
  end if;

  if (
    select count(*)
    from public.account_memberships m
    join public.profiles p on p.id = m.user_id
    where m.user_id = any(v_recipients)
      and m.role = p_audience
      and not coalesce(p.is_suspended, false)
      and p.deleted_at is null
  ) <> cardinality(v_recipients) then
    raise exception 'Recipients must be active users of the selected role';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));

  if exists (
    select 1 from public.admin_call_rooms r
    join public.admin_call_members m on m.room_id = r.id
    where m.user_id = auth.uid()
      and m.state in ('joined', 'invited')
      and r.ended_at is null and r.expires_at > now()
      and ((m.state = 'invited' and r.invite_until > now())
        or r.last_seen_at > now() - interval '45 seconds')
  ) then
    raise exception 'Finish the current group call first';
  end if;

  insert into public.admin_call_rooms(host_id, audience)
  values (auth.uid(), p_audience)
  returning id into v_room_id;

  insert into public.admin_call_members(room_id, user_id, display_name)
  select v_room_id, p.id,
    coalesce(nullif(p.full_name, ''), 'Participant')
  from public.profiles p
  where p.id = any(v_recipients) or p.id = auth.uid();

  insert into public.notifications(user_id, type, title, message, link)
  select p.id, 'admin_group_call', 'MoveZW group call',
    'An administrator invited you to a group audio call. Open MoveZW to join or decline.',
    case when p_audience = 'driver' then '/driver' else '/customer' end || '?group=' || v_room_id
  from public.profiles p
  where p.id = any(v_recipients);

  return v_room_id;
end;
$function$;

revoke all on function public.start_admin_group(uuid[], text) from public, anon;
grant execute on function public.start_admin_group(uuid[], text) to authenticated;

-- Internal customer ID enumeration remains service-role only, but now includes
-- every identity with a Customer membership.
create or replace function public.fn_all_customer_ids()
returns table(id uuid)
language sql
security definer
set search_path = ''
as $function$
  select m.user_id
  from public.account_memberships m
  join public.profiles p on p.id = m.user_id
  where m.role = 'customer'
    and p.role::text <> 'admin'
    and not coalesce(p.is_suspended, false)
    and p.deleted_at is null;
$function$;

revoke all on function public.fn_all_customer_ids() from public, anon, authenticated;
grant execute on function public.fn_all_customer_ids() to service_role;

-- Notify administrators when an existing identity adds a Driver portal.
-- The original profile trigger already covers initial driver signups.
create or replace function public.notify_admins_on_driver_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.role <> 'driver' then return new; end if;
  if exists (
    select 1 from public.profiles p
    where p.id = new.user_id and p.role::text = 'driver'
  ) then
    return new;
  end if;

  insert into public.notifications(user_id, type, title, message, link)
  select p.id, 'driver_registered', 'New driver account added',
    coalesce(nullif(trim(owner.full_name), ''), 'A user') ||
      ' added a Driver account to an existing MoveZW identity.',
    '/admin/users'
  from public.profiles p
  cross join public.profiles owner
  where owner.id = new.user_id
    and p.role::text = 'admin'
    and not coalesce(p.is_suspended, false)
    and p.deleted_at is null;

  return new;
end;
$function$;

drop trigger if exists trg_notify_admins_on_driver_membership on public.account_memberships;
create trigger trg_notify_admins_on_driver_membership
after insert on public.account_memberships
for each row execute function public.notify_admins_on_driver_membership();

create or replace function public.admin_user_directory()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role::text = 'admin'
      and not coalesce(p.is_suspended, false) and p.deleted_at is null
  ) then
    raise exception 'Administrator access required';
  end if;

  return (
    select coalesce(
      jsonb_agg(
        to_jsonb(p) || jsonb_build_object(
          'email', u.email,
          'email_confirmed_at', u.email_confirmed_at,
          'account_roles', coalesce((
            select jsonb_agg(m.role order by m.role)
            from public.account_memberships m where m.user_id = p.id
          ), '[]'::jsonb)
        ) order by p.created_at desc
      ),
      '[]'::jsonb
    )
    from public.profiles p
    join auth.users u on u.id = p.id
  );
end;
$function$;

revoke all on function public.notify_admins_on_driver_membership() from public, anon, authenticated;

-- Fleet notifications are sent to approved fleet owners by membership.
create or replace function public.enqueue_fleet_job_alerts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status::text <> 'open' then return new; end if;
  if tg_op = 'UPDATE' and old.status::text = 'open' then return new; end if;

  insert into public.notifications(user_id, type, title, message, link)
  select distinct b.owner_id, 'new_fleet_job', 'New customer job',
    coalesce(new.cargo_type::text, 'Transport') || ' · ' ||
    coalesce(new.pickup_location, 'Pickup') || ' → ' ||
    coalesce(new.destination, 'Destination'),
    '/business/jobs?request=' || new.id
  from public.businesses b
  join public.profiles p on p.id = b.owner_id
  join public.account_memberships m on m.user_id = b.owner_id and m.role = 'fleet_owner'
  where b.status::text = 'active'
    and p.role::text <> 'admin'
    and not coalesce(p.is_suspended, false)
    and p.deleted_at is null
    and not exists (
      select 1 from public.notifications n
      where n.user_id = b.owner_id
        and n.type = 'new_fleet_job'
        and n.link = '/business/jobs?request=' || new.id
    );

  return new;
end;
$function$;

revoke all on function public.enqueue_fleet_job_alerts() from public, anon, authenticated;

create or replace function public.enqueue_fleet_offer_alerts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_owner_id uuid;
  v_customer_id uuid;
  v_type text;
  v_title text;
  v_message text;
  v_link text;
begin
  if new.is_fleet_assignment is distinct from true or new.fleet_business_id is null then
    return new;
  end if;

  select b.owner_id, r.customer_id
    into v_owner_id, v_customer_id
  from public.businesses b
  join public.transport_requests r on r.id = new.request_id
  join public.profiles p on p.id = b.owner_id
  join public.account_memberships m on m.user_id = b.owner_id and m.role = 'fleet_owner'
  where b.id = new.fleet_business_id
    and b.status::text = 'active'
    and p.role::text <> 'admin'
    and not coalesce(p.is_suspended, false)
    and p.deleted_at is null;

  if v_owner_id is null then return new; end if;

  if new.status::text = 'pending' and old.status::text is distinct from 'pending' then
    v_type := 'fleet_offer_countered';
    v_title := 'Counteroffer on your fleet job';
    v_message := 'A new counteroffer was made for your fleet driver.';
  elsif new.status::text = 'accepted' and old.status::text is distinct from 'accepted' then
    v_type := 'fleet_offer_accepted';
    v_title := 'Fleet offer accepted';
    v_message := 'The customer accepted your fleet driver’s offer.';
  else
    return new;
  end if;

  v_link := '/business/jobs?request=' || new.request_id;
  insert into public.notifications(user_id, type, title, message, link)
  values (v_owner_id, v_type, v_title, v_message, v_link);
  return new;
end;
$function$;

revoke all on function public.enqueue_fleet_offer_alerts() from public, anon, authenticated;

commit;
