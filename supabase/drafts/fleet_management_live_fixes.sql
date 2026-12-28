-- MoveZW Fleet Management live-gap repair.
-- Apply only after the production schema/migration history reconciliation is approved.
-- This file is intentionally kept in drafts: do not run db push against production
-- until the repository migration history has been reconciled.

-- 1) Restore the owner/admin read and write policies that were present in the
-- reviewed fleet schema but are missing from the hosted project.
do $policies$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='fleet_driver_roster' and policyname='fleet_roster_owner_access') then
    create policy fleet_roster_owner_access on public.fleet_driver_roster
      for all to authenticated
      using (public.fleet_business_access(business_id, false))
      with check (public.fleet_business_access(business_id, true) and owner_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='fleet_expenses' and policyname='fleet_expenses_owner_access') then
    create policy fleet_expenses_owner_access on public.fleet_expenses
      for all to authenticated
      using (public.fleet_business_access(business_id, false) and owner_id = auth.uid())
      with check (public.fleet_business_access(business_id, true) and owner_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='fleet_subscription_settings' and policyname='fleet_subscription_settings_admin_read') then
    create policy fleet_subscription_settings_admin_read on public.fleet_subscription_settings
      for select to authenticated using (public.is_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='fleet_subscriptions' and policyname='fleet_subscriptions_owner_read') then
    create policy fleet_subscriptions_owner_read on public.fleet_subscriptions
      for select to authenticated using (owner_id = auth.uid() or public.is_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='fleet_subscription_transactions' and policyname='fleet_subscription_transactions_owner_read') then
    create policy fleet_subscription_transactions_owner_read on public.fleet_subscription_transactions
      for select to authenticated using (owner_id = auth.uid() or public.is_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='fleet_top_up_requests' and policyname='fleet_topups_owner_access') then
    create policy fleet_topups_owner_access on public.fleet_top_up_requests
      for select to authenticated using (owner_id = auth.uid() or public.is_admin());
  end if;
end
$policies$;

grant select, insert, update, delete on public.fleet_driver_roster, public.fleet_expenses to authenticated;
grant select on public.fleet_subscription_settings, public.fleet_subscriptions,
  public.fleet_subscription_transactions, public.fleet_top_up_requests to authenticated;
revoke insert, update, delete on public.fleet_subscription_settings,
  public.fleet_subscriptions, public.fleet_subscription_transactions,
  public.fleet_top_up_requests from anon, authenticated;

-- 2) Dashboard history RPC. It returns only jobs linked to this fleet's offers.
create or replace function public.fleet_business_jobs(p_business_id uuid)
returns setof public.transport_requests
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not public.fleet_business_access(p_business_id, false) then
    raise exception 'Not authorized to view this fleet' using errcode = '42501';
  end if;
  return query
    select r.*
      from public.transport_requests r
     where exists (
       select 1
         from public.offers o
        where o.request_id = r.id
          and o.is_fleet_assignment
          and o.fleet_business_id = p_business_id
          and (
            o.id = r.accepted_offer_id
            or (r.status::text = 'open' and o.status::text = 'pending')
          )
     )
     order by r.created_at desc
     limit 200;
end;
$function$;
revoke all on function public.fleet_business_jobs(uuid) from public, anon;
grant execute on function public.fleet_business_jobs(uuid) to authenticated;

-- 3) Subscription wallet gate on both job discovery and server-side assignment.
create or replace function public.fleet_open_jobs()
returns table (
  id uuid, customer_id uuid, customer_name text, pickup_location text,
  destination text, cargo_type text, cargo_weight text, cargo_description text,
  budget numeric, timing text, scheduled_date timestamptz, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_business_id uuid;
  v_allowed boolean;
begin
  select b.id into v_business_id
    from public.businesses b
   where b.status::text = 'active'
     and (b.owner_id = auth.uid() or exists (
       select 1 from public.fleet_business_members m
       where m.business_id = b.id and m.user_id = auth.uid()
         and m.status = 'active' and m.member_role = 'manager'
     ))
   order by b.created_at desc limit 1;
  if v_business_id is null then raise exception 'An approved fleet account is required'; end if;

  select (not coalesce(w.access_disabled, false))
     and (not coalesce(s.enabled, false) or coalesce(w.balance, 0) > 0)
    into v_allowed
    from public.fleet_subscription_settings s
    left join public.fleet_subscriptions w on w.business_id = v_business_id
   where s.singleton = true;
  if not coalesce(v_allowed, false) then return; end if;

  return query
    select r.id, r.customer_id, r.customer_name, r.pickup_location, r.destination,
           r.cargo_type::text, r.cargo_weight, r.cargo_description, r.budget,
           r.timing::text, r.scheduled_date, r.created_at
      from public.transport_requests r
     where r.status::text = 'open'
     order by r.created_at desc
     limit 100;
end;
$function$;
revoke all on function public.fleet_open_jobs() from public, anon;
grant execute on function public.fleet_open_jobs() to authenticated;

-- Delegated managers must see only drivers in the business they manage.
create or replace function public.fleet_eligible_drivers()
returns table (
  roster_id uuid,
  profile_id uuid,
  user_id uuid,
  full_name text,
  phone text,
  vehicle_type text,
  rating_avg numeric,
  completed_jobs integer,
  availability_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_business_id uuid;
begin
  select b.id into v_business_id
    from public.businesses b
   where b.status::text = 'active'
     and (b.owner_id = auth.uid() or exists (
       select 1 from public.fleet_business_members m
       where m.business_id = b.id and m.user_id = auth.uid()
         and m.status = 'active' and m.member_role = 'manager'
     ))
   order by b.created_at desc limit 1;
  if v_business_id is null then raise exception 'An approved fleet account is required'; end if;

  return query
    select r.id, d.id, d.user_id, d.full_name, d.phone,
           d.vehicle_type::text, d.rating_avg, d.completed_jobs,
           d.availability_status::text
      from public.fleet_driver_roster r
      join public.driver_profiles d on d.user_id = r.linked_user_id
      join public.profiles p on p.id = d.user_id
     where r.business_id = v_business_id
       and r.status = 'active'
       and d.verification_status::text = 'approved'
       and d.availability_status::text = 'online'
       and not coalesce(p.is_suspended, false)
       and p.deleted_at is null;
end;
$function$;
revoke all on function public.fleet_eligible_drivers() from public, anon;
grant execute on function public.fleet_eligible_drivers() to authenticated;

create or replace function public.create_fleet_assignment(
  p_request_id uuid,
  p_roster_id uuid,
  p_price numeric,
  p_eta_minutes integer default null
) returns public.offers
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_business public.businesses;
  v_roster public.fleet_driver_roster;
  v_driver public.driver_profiles;
  v_request public.transport_requests;
  v_offer public.offers;
  v_wallet public.fleet_subscriptions;
  v_settings public.fleet_subscription_settings;
begin
  if auth.uid() is null then raise exception 'Sign in to assign a fleet driver'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Enter a valid price'; end if;
  if p_eta_minutes is not null and p_eta_minutes <= 0 then raise exception 'Enter a valid arrival time'; end if;

  select * into v_business from public.businesses
   where status::text = 'active'
     and (owner_id = auth.uid() or exists (
       select 1 from public.fleet_business_members m
       where m.business_id = businesses.id and m.user_id = auth.uid()
         and m.status = 'active' and m.member_role = 'manager'
     ))
   order by created_at desc limit 1;
  if v_business.id is null then raise exception 'An approved fleet account is required'; end if;

  select * into v_settings from public.fleet_subscription_settings where singleton = true;
  insert into public.fleet_subscriptions(business_id, owner_id)
  values (v_business.id, v_business.owner_id)
  on conflict (business_id) do nothing;
  select * into v_wallet from public.fleet_subscriptions
   where business_id = v_business.id for update;
  if v_wallet.access_disabled then raise exception 'Fleet job access has been disabled by MoveZW'; end if;
  if coalesce(v_settings.enabled, false) and coalesce(v_wallet.balance, 0) <= 0 then
    raise exception 'Your fleet wallet is empty. Top up to access new jobs.';
  end if;

  select * into v_roster from public.fleet_driver_roster
   where id = p_roster_id and business_id = v_business.id and status = 'active';
  if v_roster.id is null or v_roster.linked_user_id is null then
    raise exception 'Choose a linked fleet driver';
  end if;

  select * into v_driver from public.driver_profiles
   where user_id = v_roster.linked_user_id
     and verification_status::text = 'approved'
     and availability_status::text = 'online'
   order by created_at desc limit 1;
  if v_driver.id is null then raise exception 'The selected driver must be verified and online'; end if;
  if exists (select 1 from public.profiles where id = v_driver.user_id and
      (coalesce(is_suspended, false) or deleted_at is not null)) then
    raise exception 'This driver account is unavailable';
  end if;

  select * into v_request from public.transport_requests
   where id = p_request_id and status::text = 'open' for update;
  if v_request.id is null then raise exception 'This job is no longer open'; end if;

  if exists (
    select 1 from public.offers o
     where o.request_id = p_request_id and o.driver_id = v_driver.user_id
       and o.status::text = 'pending'
  ) then raise exception 'This driver already has a pending offer for the job'; end if;

  insert into public.offers (
    request_id, customer_id, driver_id, driver_profile_id, driver_name,
    driver_photo_url, verified, vehicle_type, vehicle_name, license_plate,
    driver_rating, completed_jobs, eta_minutes, price, note, status,
    last_countered_by, is_fleet_assignment, fleet_business_id, fleet_business_name
  ) values (
    v_request.id, v_request.customer_id, v_driver.user_id, v_driver.id,
    v_driver.full_name, coalesce(v_driver.profile_picture_url, ''), true,
    v_driver.vehicle_type, v_driver.vehicle_name, v_driver.license_plate,
    coalesce(v_driver.rating_avg, 0), coalesce(v_driver.completed_jobs, 0),
    p_eta_minutes, round(p_price, 2),
    'Fleet assignment proposed by ' || v_business.company_name,
    'pending', v_driver.user_id, true, v_business.id, v_business.company_name
  ) returning * into v_offer;

  insert into public.notifications(user_id, type, title, message, link)
  values (
    v_request.customer_id, 'new_offer', 'Fleet assignment proposed',
    v_business.company_name || ' proposed ' || v_driver.full_name ||
      ' for your ' || coalesce(v_request.cargo_type::text, 'transport') || ' request.',
    '/customer/request/' || v_request.id
  );
  return v_offer;
end;
$function$;
revoke all on function public.create_fleet_assignment(uuid, uuid, numeric, integer) from public, anon;
grant execute on function public.create_fleet_assignment(uuid, uuid, numeric, integer) to authenticated;

-- 4) Restore the completion charge trigger. The partial unique index makes the
-- charge idempotent if a job status is updated repeatedly.
create or replace function public.charge_fleet_subscription_on_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_offer public.offers;
  v_settings public.fleet_subscription_settings;
  v_business public.businesses;
  v_wallet public.fleet_subscriptions;
  v_commission numeric(12,2);
  v_due numeric(12,2);
  v_deduction numeric(12,2);
  v_balance numeric(12,2);
  v_tx uuid;
begin
  if new.status::text <> 'completed' or old.status::text = 'completed'
     or new.accepted_offer_id is null then return new; end if;

  select * into v_offer from public.offers
   where id = new.accepted_offer_id and is_fleet_assignment;
  if v_offer.id is null or v_offer.fleet_business_id is null then return new; end if;

  select * into v_settings from public.fleet_subscription_settings where singleton = true;
  if not coalesce(v_settings.enabled, false) then return new; end if;

  select * into v_business from public.businesses where id = v_offer.fleet_business_id;
  if v_business.id is null then return new; end if;

  insert into public.fleet_subscriptions(business_id, owner_id)
  values (v_business.id, v_business.owner_id)
  on conflict (business_id) do nothing;
  select * into v_wallet from public.fleet_subscriptions
   where business_id = v_business.id for update;
  if v_wallet.access_disabled then return new; end if;

  v_commission := round(coalesce(new.accepted_price, v_offer.price, 0) *
    v_settings.fleet_commission_rate, 2);
  v_due := round(v_commission * v_settings.subscription_rate, 2);
  if v_due <= 0 then return new; end if;
  v_deduction := least(v_due, v_wallet.balance);
  v_balance := v_wallet.balance - v_deduction;

  insert into public.fleet_subscription_transactions(
    business_id, owner_id, type, direction, amount, balance_after,
    commission_base, rate_used, job_id, reference, note
  ) values (
    v_business.id, v_business.owner_id, 'deduction', 'out',
    v_deduction, v_balance, v_commission, v_settings.subscription_rate,
    new.id, 'JOB-' || new.id::text,
    'Fleet subscription charge on completed delivery'
  )
  on conflict (job_id) where type = 'deduction' and job_id is not null
  do nothing
  returning id into v_tx;

  if v_tx is null then return new; end if;

  update public.fleet_subscriptions
     set balance = v_balance,
         total_deductions = total_deductions + v_deduction,
         last_transaction_at = now(),
         updated_at = now()
   where id = v_wallet.id;
  return new;
end;
$function$;
revoke all on function public.charge_fleet_subscription_on_completion() from public, anon, authenticated;

drop trigger if exists fleet_charge_subscription_on_completion on public.transport_requests;
create trigger fleet_charge_subscription_on_completion
after update of status on public.transport_requests
for each row execute function public.charge_fleet_subscription_on_completion();
