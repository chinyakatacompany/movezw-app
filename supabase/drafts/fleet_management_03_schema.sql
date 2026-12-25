-- DRAFT ONLY. This is additive Fleet Management schema for local review.
-- Do not run against MoveZW-v2 until its live schema and migration history
-- have been reconciled. This draft does not delete or rewrite existing rows.

begin;

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_name text,
  company_name text not null,
  industry text not null default 'Logistics',
  contact_email text not null,
  contact_phone text,
  address text,
  tax_id text,
  national_id_path text,
  registration_doc_path text,
  fleet_size integer,
  status text not null default 'pending'
    check (status in ('active', 'suspended', 'pending', 'rejected')),
  review_note text,
  reviewed_by_id uuid references auth.users(id),
  reviewed_at timestamptz,
  monthly_budget numeric(12,2) not null default 0 check (monthly_budget >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.businesses
  add column if not exists owner_name text,
  add column if not exists company_name text,
  add column if not exists industry text not null default 'Logistics',
  add column if not exists contact_email text,
  add column if not exists contact_phone text,
  add column if not exists address text,
  add column if not exists tax_id text,
  add column if not exists national_id_path text,
  add column if not exists registration_doc_path text,
  add column if not exists fleet_size integer,
  add column if not exists status text not null default 'pending',
  add column if not exists review_note text,
  add column if not exists reviewed_by_id uuid,
  add column if not exists reviewed_at timestamptz,
  add column if not exists monthly_budget numeric(12,2) not null default 0,
  add column if not exists updated_at timestamptz not null default now();

create index if not exists businesses_owner_created_idx
  on public.businesses(owner_id, created_at desc);

create or replace function public.enforce_fleet_business_approval()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if not exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.role::text = 'fleet_owner'
  ) then
    raise exception 'Only fleet owners may manage fleet applications'
      using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.owner_id is distinct from auth.uid() then
      raise exception 'A fleet application must belong to the signed-in owner'
        using errcode = '42501';
    end if;
    new.status := 'pending';
  else
    if old.owner_id is distinct from auth.uid()
       or new.owner_id is distinct from old.owner_id then
      raise exception 'You may only update your own fleet application'
        using errcode = '42501';
    end if;
    if new.status is distinct from old.status
       or new.reviewed_by_id is distinct from old.reviewed_by_id
       or new.reviewed_at is distinct from old.reviewed_at then
      raise exception 'Only a MoveZW administrator may review fleet applications'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_fleet_business_approval() from public, anon, authenticated;

do $trigger$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'trg_enforce_fleet_business_approval'
       and tgrelid = 'public.businesses'::regclass
       and not tgisinternal
  ) then
    create trigger trg_enforce_fleet_business_approval
    before insert or update on public.businesses
    for each row execute function public.enforce_fleet_business_approval();
  end if;
end
$trigger$;

create table if not exists public.fleet_driver_roster (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  full_name text not null,
  phone text,
  invite_email text,
  linked_user_id uuid references auth.users(id) on delete set null,
  vehicle_type text not null default 'Pickup',
  location_area text,
  assignment_mode text not null default 'bidding_allowed'
    check (assignment_mode in ('assignment_only', 'bidding_allowed')),
  status text not null default 'invited'
    check (status in ('invited', 'active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (invite_email is null or length(trim(invite_email)) > 3)
);

create index if not exists fleet_driver_roster_business_idx
  on public.fleet_driver_roster(business_id, created_at desc);
create index if not exists fleet_driver_roster_user_idx
  on public.fleet_driver_roster(linked_user_id)
  where linked_user_id is not null;
create unique index if not exists fleet_driver_roster_pending_email_idx
  on public.fleet_driver_roster(business_id, lower(invite_email))
  where invite_email is not null and status = 'invited';

create table if not exists public.fleet_vehicles (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  vehicle_type text not null,
  plate_number text not null,
  model text,
  year integer check (year is null or year between 1900 and 2200),
  capacity_kg numeric(12,2) check (capacity_kg is null or capacity_kg > 0),
  photo_path text,
  assigned_driver_id uuid references public.fleet_driver_roster(id) on delete set null,
  assigned_driver_name text,
  status text not null default 'active'
    check (status in ('active', 'in_maintenance', 'retired')),
  last_maintenance_date timestamptz,
  next_maintenance_date timestamptz,
  odometer_km numeric(12,2) not null default 0 check (odometer_km >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, plate_number)
);

create index if not exists fleet_vehicles_business_created_idx
  on public.fleet_vehicles(business_id, created_at desc);
create index if not exists fleet_vehicles_assigned_driver_idx
  on public.fleet_vehicles(assigned_driver_id);

create table if not exists public.fleet_expenses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  vehicle_id uuid references public.fleet_vehicles(id) on delete set null,
  vehicle_plate text,
  type text not null check (type in ('service', 'fuel', 'repair', 'other')),
  amount numeric(12,2) not null check (amount > 0),
  expense_date date not null default current_date,
  odometer_km numeric(12,2) check (odometer_km is null or odometer_km >= 0),
  note text,
  recorded_by_id uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists fleet_expenses_business_date_idx
  on public.fleet_expenses(business_id, expense_date desc);

create table if not exists public.fleet_subscription_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  subscription_rate numeric(6,5) not null default 0.10
    check (subscription_rate between 0 and 0.50),
  fleet_commission_rate numeric(6,5) not null default 0.08
    check (fleet_commission_rate between 0 and 0.50),
  low_balance_threshold numeric(12,2) not null default 5
    check (low_balance_threshold >= 0),
  updated_by_id uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

insert into public.fleet_subscription_settings(singleton)
values (true)
on conflict (singleton) do nothing;

create table if not exists public.fleet_subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  balance numeric(12,2) not null default 0 check (balance >= 0),
  total_top_up numeric(12,2) not null default 0 check (total_top_up >= 0),
  total_deductions numeric(12,2) not null default 0 check (total_deductions >= 0),
  access_disabled boolean not null default false,
  last_transaction_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.fleet_subscription_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('topup', 'deduction', 'adjustment')),
  direction text not null check (direction in ('in', 'out')),
  amount numeric(12,2) not null check (amount >= 0),
  balance_after numeric(12,2) not null check (balance_after >= 0),
  commission_base numeric(12,2),
  rate_used numeric(6,5),
  job_id uuid references public.transport_requests(id) on delete set null,
  reference text not null,
  status text not null default 'completed' check (status in ('completed', 'reversed')),
  note text,
  created_at timestamptz not null default now()
);

create unique index if not exists fleet_subscription_job_deduction_idx
  on public.fleet_subscription_transactions(job_id)
  where type = 'deduction' and job_id is not null;
create index if not exists fleet_subscription_transactions_business_idx
  on public.fleet_subscription_transactions(business_id, created_at desc);

create table if not exists public.fleet_top_up_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0 and amount <= 5000),
  payer_phone text,
  payment_reference text not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  decided_by_id uuid references auth.users(id),
  decided_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now()
);

create index if not exists fleet_top_up_requests_status_idx
  on public.fleet_top_up_requests(status, created_at desc);

alter table public.offers
  add column if not exists is_fleet_assignment boolean not null default false,
  add column if not exists fleet_business_id uuid references public.businesses(id) on delete set null,
  add column if not exists fleet_business_name text;

create index if not exists offers_fleet_business_idx
  on public.offers(fleet_business_id, created_at desc)
  where is_fleet_assignment;

create or replace function public.fleet_business_access(
  p_business_id uuid,
  p_require_active boolean default true
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.businesses b
    where b.id = p_business_id
      and (b.owner_id = auth.uid() or public.is_admin())
      and (not p_require_active or b.status = 'active' or public.is_admin())
  );
$$;

revoke all on function public.fleet_business_access(uuid, boolean) from public, anon;
grant execute on function public.fleet_business_access(uuid, boolean) to authenticated, service_role;

alter table public.businesses enable row level security;
alter table public.fleet_driver_roster enable row level security;
alter table public.fleet_vehicles enable row level security;
alter table public.fleet_expenses enable row level security;
alter table public.fleet_subscription_settings enable row level security;
alter table public.fleet_subscriptions enable row level security;
alter table public.fleet_subscription_transactions enable row level security;
alter table public.fleet_top_up_requests enable row level security;

do $policies$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='businesses' and policyname='fleet_business_read_owner_admin') then
    create policy fleet_business_read_owner_admin on public.businesses
      for select to authenticated using (owner_id = auth.uid() or public.is_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='businesses' and policyname='fleet_business_insert_owner') then
    create policy fleet_business_insert_owner on public.businesses
      for insert to authenticated with check (owner_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='businesses' and policyname='fleet_business_update_owner_admin') then
    create policy fleet_business_update_owner_admin on public.businesses
      for update to authenticated
      using (owner_id = auth.uid() or public.is_admin())
      with check (owner_id = auth.uid() or public.is_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='fleet_driver_roster' and policyname='fleet_roster_owner_access') then
    create policy fleet_roster_owner_access on public.fleet_driver_roster
      for all to authenticated
      using (public.fleet_business_access(business_id, false))
      with check (public.fleet_business_access(business_id, true) and owner_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='fleet_vehicles' and policyname='fleet_vehicles_owner_access') then
    create policy fleet_vehicles_owner_access on public.fleet_vehicles
      for all to authenticated
      using (public.fleet_business_access(business_id, false))
      with check (public.fleet_business_access(business_id, true));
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
      for all to authenticated
      using (owner_id = auth.uid() or public.is_admin())
      with check (owner_id = auth.uid() or public.is_admin());
  end if;
end
$policies$;

grant select, insert, update on public.businesses to authenticated;
grant select, insert, update, delete on public.fleet_driver_roster to authenticated;
grant select, insert, update, delete on public.fleet_vehicles to authenticated;
grant select, insert, update, delete on public.fleet_expenses to authenticated;
grant select on public.fleet_subscription_settings, public.fleet_subscriptions,
  public.fleet_subscription_transactions to authenticated;
grant select, insert on public.fleet_top_up_requests to authenticated;
grant all on public.businesses, public.fleet_driver_roster, public.fleet_vehicles,
  public.fleet_expenses, public.fleet_subscription_settings, public.fleet_subscriptions,
  public.fleet_subscription_transactions, public.fleet_top_up_requests to service_role;

create or replace function public.protect_fleet_driver_roster_link()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.owner_id is distinct from auth.uid()
     or not exists (
       select 1 from public.businesses b
        where b.id = new.business_id
          and b.owner_id = auth.uid()
          and b.status = 'active'
     ) then
    raise exception 'Only the approved fleet owner may manage this roster'
      using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    new.linked_user_id := null;
    new.status := 'invited';
  else
    if new.owner_id is distinct from old.owner_id
       or new.business_id is distinct from old.business_id
       or (new.linked_user_id is distinct from old.linked_user_id and pg_trigger_depth() <= 1) then
      raise exception 'Fleet driver ownership and account links cannot be changed directly'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.protect_fleet_driver_roster_link() from public, anon, authenticated;

create or replace function public.link_existing_driver_to_fleet_invite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.invite_email is not null then
    update public.fleet_driver_roster r
       set linked_user_id = d.user_id,
           status = 'active',
           updated_at = now()
      from public.driver_profiles d
      join auth.users u on u.id = d.user_id
     where r.id = new.id
       and lower(u.email) = lower(new.invite_email)
       and d.verification_status::text = 'approved'
       and r.linked_user_id is null
       and r.status = 'invited';
  end if;
  return new;
end;
$$;

create or replace function public.link_fleet_invites_after_driver_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  select u.email into v_email
    from auth.users u
    join public.driver_profiles d on d.user_id = u.id
   where u.id = new.user_id
     and d.verification_status::text = 'approved';
  if v_email is not null then
    update public.fleet_driver_roster
       set linked_user_id = new.user_id,
           status = 'active',
           updated_at = now()
     where lower(invite_email) = lower(v_email)
       and linked_user_id is null
       and status = 'invited';
  end if;
  return new;
end;
$$;

revoke all on function public.link_existing_driver_to_fleet_invite() from public, anon, authenticated;
revoke all on function public.link_fleet_invites_after_driver_signup() from public, anon, authenticated;

do $trigger$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'fleet_protect_driver_roster_link'
       and tgrelid = 'public.fleet_driver_roster'::regclass
       and not tgisinternal
  ) then
    create trigger fleet_protect_driver_roster_link
    before insert or update on public.fleet_driver_roster
    for each row execute function public.protect_fleet_driver_roster_link();
  end if;
  if not exists (
    select 1 from pg_trigger
     where tgname = 'fleet_link_existing_driver_to_invite'
       and tgrelid = 'public.fleet_driver_roster'::regclass
       and not tgisinternal
  ) then
    create trigger fleet_link_existing_driver_to_invite
    after insert on public.fleet_driver_roster
    for each row execute function public.link_existing_driver_to_fleet_invite();
  end if;
  if not exists (
    select 1 from pg_trigger
     where tgname = 'fleet_link_invite_after_driver_signup'
       and tgrelid = 'public.driver_profiles'::regclass
       and not tgisinternal
  ) then
    create trigger fleet_link_invite_after_driver_signup
    after insert or update of verification_status on public.driver_profiles
    for each row execute function public.link_fleet_invites_after_driver_signup();
  end if;
end
$trigger$;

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
as $$
declare
  v_business_id uuid;
begin
  select b.id into v_business_id
    from public.businesses b
   where b.owner_id = auth.uid() and b.status = 'active'
   order by b.created_at desc
   limit 1;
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
$$;

revoke all on function public.fleet_eligible_drivers() from public, anon;
grant execute on function public.fleet_eligible_drivers() to authenticated;

create or replace function public.fleet_open_jobs()
returns table (
  id uuid,
  customer_id uuid,
  customer_name text,
  pickup_location text,
  destination text,
  cargo_type text,
  cargo_weight text,
  cargo_description text,
  budget numeric,
  timing text,
  scheduled_date timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_allowed boolean;
begin
  select b.id into v_business_id
    from public.businesses b
   where b.owner_id = auth.uid() and b.status = 'active'
   order by b.created_at desc
   limit 1;
  if v_business_id is null then raise exception 'An approved fleet account is required'; end if;

  select not coalesce(w.access_disabled, false)
     and (not s.enabled or coalesce(w.balance, 0) > 0)
    into v_allowed
    from public.fleet_subscription_settings s
    left join public.fleet_subscriptions w on w.business_id = v_business_id
   where s.singleton = true;
  if not coalesce(v_allowed, true) then return; end if;

  return query
  select r.id, r.customer_id, r.customer_name, r.pickup_location, r.destination,
         r.cargo_type::text, r.cargo_weight, r.cargo_description, r.budget,
         r.timing::text, r.scheduled_date, r.created_at
    from public.transport_requests r
   where r.status::text = 'open'
   order by r.created_at desc
   limit 100;
end;
$$;

revoke all on function public.fleet_open_jobs() from public, anon;
grant execute on function public.fleet_open_jobs() to authenticated;

create or replace function public.review_fleet_business(
  p_business_id uuid,
  p_approve boolean,
  p_review_note text default null
) returns public.businesses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business public.businesses;
begin
  if not public.is_admin() then raise exception 'Administrator access required'; end if;
  select * into v_business from public.businesses
   where id = p_business_id for update;
  if v_business.id is null then raise exception 'Fleet application not found'; end if;
  if v_business.status <> 'pending' then raise exception 'This fleet application has already been reviewed'; end if;

  update public.businesses
     set status = case when p_approve then 'active' else 'rejected' end,
         review_note = nullif(trim(p_review_note), ''),
         reviewed_by_id = auth.uid(),
         reviewed_at = now(),
         updated_at = now()
   where id = p_business_id
   returning * into v_business;
  return v_business;
end;
$$;

revoke all on function public.review_fleet_business(uuid, boolean, text) from public, anon;
grant execute on function public.review_fleet_business(uuid, boolean, text) to authenticated;

create or replace function public.fleet_business_jobs(p_business_id uuid)
returns setof public.transport_requests
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.fleet_business_access(p_business_id, false) then
    raise exception 'Not authorized to view this fleet';
  end if;
  return query
  select r.*
    from public.transport_requests r
    join public.offers o on o.request_id = r.id
   where o.is_fleet_assignment
     and o.fleet_business_id = p_business_id
   order by r.created_at desc
   limit 200;
end;
$$;

revoke all on function public.fleet_business_jobs(uuid) from public, anon;
grant execute on function public.fleet_business_jobs(uuid) to authenticated;

create or replace function public.create_fleet_assignment(
  p_request_id uuid,
  p_roster_id uuid,
  p_price numeric,
  p_eta_minutes integer default null
) returns public.offers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business public.businesses;
  v_roster public.fleet_driver_roster;
  v_driver public.driver_profiles;
  v_request public.transport_requests;
  v_offer public.offers;
begin
  if auth.uid() is null then raise exception 'Sign in to assign a fleet driver'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Enter a valid price'; end if;
  if p_eta_minutes is not null and p_eta_minutes <= 0 then raise exception 'Enter a valid arrival time'; end if;

  select * into v_business from public.businesses
   where owner_id = auth.uid() and status = 'active'
   order by created_at desc limit 1;
  if v_business.id is null then raise exception 'An approved fleet account is required'; end if;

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
    v_request.customer_id,
    'new_offer',
    'Fleet assignment proposed',
    v_business.company_name || ' proposed ' || v_driver.full_name ||
      ' for your ' || coalesce(v_request.cargo_type::text, 'transport') || ' request.',
    '/customer/request/' || v_request.id
  );

  return v_offer;
end;
$$;

revoke all on function public.create_fleet_assignment(uuid, uuid, numeric, integer) from public, anon;
grant execute on function public.create_fleet_assignment(uuid, uuid, numeric, integer) to authenticated;

create or replace function public.request_fleet_top_up(
  p_amount numeric,
  p_payer_phone text,
  p_payment_reference text
) returns public.fleet_top_up_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business public.businesses;
  v_request public.fleet_top_up_requests;
begin
  select * into v_business from public.businesses
   where owner_id = auth.uid() and status = 'active'
   order by created_at desc limit 1;
  if v_business.id is null then raise exception 'An approved fleet account is required'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 5000 then raise exception 'Top-up must be between $0.01 and $5,000'; end if;
  if nullif(trim(p_payment_reference), '') is null then raise exception 'Enter the payment reference'; end if;

  insert into public.fleet_subscriptions(business_id, owner_id)
  values (v_business.id, v_business.owner_id)
  on conflict (business_id) do nothing;

  insert into public.fleet_top_up_requests(
    business_id, owner_id, amount, payer_phone, payment_reference
  ) values (
    v_business.id, auth.uid(), round(p_amount, 2),
    nullif(trim(p_payer_phone), ''), trim(p_payment_reference)
  ) returning * into v_request;

  return v_request;
end;
$$;

revoke all on function public.request_fleet_top_up(numeric, text, text) from public, anon;
grant execute on function public.request_fleet_top_up(numeric, text, text) to authenticated;

create or replace function public.review_fleet_top_up(
  p_request_id uuid,
  p_approve boolean,
  p_admin_note text default null
) returns public.fleet_top_up_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.fleet_top_up_requests;
  v_wallet public.fleet_subscriptions;
  v_after numeric(12,2);
begin
  if not public.is_admin() then raise exception 'Administrator access required'; end if;
  select * into v_request from public.fleet_top_up_requests
   where id = p_request_id for update;
  if v_request.id is null then raise exception 'Top-up request not found'; end if;
  if v_request.status <> 'pending' then raise exception 'This top-up has already been reviewed'; end if;

  update public.fleet_top_up_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by_id = auth.uid(), decided_at = now(),
         admin_note = nullif(trim(p_admin_note), '')
   where id = p_request_id returning * into v_request;

  if p_approve then
    insert into public.fleet_subscriptions(business_id, owner_id)
    values (v_request.business_id, v_request.owner_id)
    on conflict (business_id) do nothing;
    select * into v_wallet from public.fleet_subscriptions
     where business_id = v_request.business_id for update;
    v_after := v_wallet.balance + v_request.amount;
    update public.fleet_subscriptions
       set balance = v_after,
           total_top_up = total_top_up + v_request.amount,
           last_transaction_at = now(),
           updated_at = now()
     where id = v_wallet.id;
    insert into public.fleet_subscription_transactions(
      business_id, owner_id, type, direction, amount, balance_after,
      reference, note
    ) values (
      v_request.business_id, v_request.owner_id, 'topup', 'in',
      v_request.amount, v_after, 'TOPUP-' || v_request.id::text,
      'Administrator-approved fleet top-up'
    );
  end if;

  return v_request;
end;
$$;

revoke all on function public.review_fleet_top_up(uuid, boolean, text) from public, anon;
grant execute on function public.review_fleet_top_up(uuid, boolean, text) to authenticated;

create or replace function public.set_fleet_subscription_access(
  p_business_id uuid,
  p_access_disabled boolean
) returns public.fleet_subscriptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business public.businesses;
  v_wallet public.fleet_subscriptions;
begin
  if not public.is_admin() then raise exception 'Administrator access required'; end if;
  select * into v_business from public.businesses where id = p_business_id;
  if v_business.id is null then raise exception 'Fleet business not found'; end if;
  insert into public.fleet_subscriptions(business_id, owner_id)
  values (v_business.id, v_business.owner_id)
  on conflict (business_id) do nothing;
  update public.fleet_subscriptions
     set access_disabled = p_access_disabled, updated_at = now()
   where business_id = p_business_id
   returning * into v_wallet;
  return v_wallet;
end;
$$;

revoke all on function public.set_fleet_subscription_access(uuid, boolean) from public, anon;
grant execute on function public.set_fleet_subscription_access(uuid, boolean) to authenticated;

create or replace function public.update_fleet_subscription_settings(
  p_enabled boolean,
  p_rate numeric,
  p_fleet_commission_rate numeric,
  p_low_balance numeric
) returns public.fleet_subscription_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.fleet_subscription_settings;
begin
  if not public.is_admin() then raise exception 'Administrator access required'; end if;
  if p_rate is null or p_rate < 0 or p_rate > 0.5 then raise exception 'Subscription rate must be between 0%% and 50%%'; end if;
  if p_fleet_commission_rate is null or p_fleet_commission_rate < 0 or p_fleet_commission_rate > 0.5 then raise exception 'Fleet commission rate must be between 0%% and 50%%'; end if;
  if p_low_balance is null or p_low_balance < 0 then raise exception 'Low balance threshold cannot be negative'; end if;
  update public.fleet_subscription_settings
     set enabled = p_enabled,
         subscription_rate = p_rate,
         fleet_commission_rate = p_fleet_commission_rate,
         low_balance_threshold = p_low_balance,
         updated_by_id = auth.uid(),
         updated_at = now()
   where singleton = true returning * into v_settings;
  return v_settings;
end;
$$;

revoke all on function public.update_fleet_subscription_settings(boolean, numeric, numeric, numeric) from public, anon;
grant execute on function public.update_fleet_subscription_settings(boolean, numeric, numeric, numeric) to authenticated;

create or replace function public.charge_fleet_subscription_on_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.charge_fleet_subscription_on_completion() from public, anon, authenticated;

do $trigger$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'fleet_charge_subscription_on_completion'
       and tgrelid = 'public.transport_requests'::regclass
       and not tgisinternal
  ) then
    create trigger fleet_charge_subscription_on_completion
    after update of status on public.transport_requests
    for each row execute function public.charge_fleet_subscription_on_completion();
  end if;
end
$trigger$;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'fleet-verification-docs',
  'fleet-verification-docs',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png']
)
on conflict (id) do nothing;

do $storage_policies$
begin
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='fleet_docs_owner_read_admin') then
    create policy fleet_docs_owner_read_admin on storage.objects
      for select to authenticated
      using (bucket_id = 'fleet-verification-docs'
        and (name like auth.uid()::text || '/%' or public.is_admin()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='fleet_docs_owner_insert') then
    create policy fleet_docs_owner_insert on storage.objects
      for insert to authenticated
      with check (bucket_id = 'fleet-verification-docs'
        and name like auth.uid()::text || '/%');
  end if;
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='fleet_docs_owner_update') then
    create policy fleet_docs_owner_update on storage.objects
      for update to authenticated
      using (bucket_id = 'fleet-verification-docs'
        and name like auth.uid()::text || '/%')
      with check (bucket_id = 'fleet-verification-docs'
        and name like auth.uid()::text || '/%');
  end if;
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='fleet_docs_owner_delete') then
    create policy fleet_docs_owner_delete on storage.objects
      for delete to authenticated
      using (bucket_id = 'fleet-verification-docs'
        and name like auth.uid()::text || '/%');
  end if;
end
$storage_policies$;

commit;
