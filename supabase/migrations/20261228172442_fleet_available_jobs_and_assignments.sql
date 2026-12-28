-- Fleet customer job discovery and fleet offer/assignment visibility.
-- Both RPCs are restricted to an authenticated, active fleet owner.

create or replace function public.fleet_available_jobs(
  p_page integer default 1,
  p_page_size integer default 20
)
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
  created_at timestamptz,
  vehicle_category text,
  road_distance_km numeric,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_business_id uuid;
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_page_size integer := least(greatest(coalesce(p_page_size, 20), 1), 50);
begin
  if auth.uid() is null then
    raise exception 'Sign in to view fleet jobs' using errcode = '42501';
  end if;

  select b.id into v_business_id
  from public.businesses b
  where b.owner_id = auth.uid() and b.status::text = 'active'
  order by b.created_at desc
  limit 1;

  if v_business_id is null then
    raise exception 'An approved fleet account is required' using errcode = '42501';
  end if;

  return query
  select
    r.id, r.customer_id, r.customer_name, r.pickup_location, r.destination,
    r.cargo_type::text, r.cargo_weight, r.cargo_description, r.budget,
    r.timing::text, r.scheduled_date, r.created_at, r.vehicle_category,
    r.road_distance_km, count(*) over() as total_count
  from public.transport_requests r
  where r.status::text = 'open'
  order by r.created_at desc
  limit v_page_size
  offset ((v_page - 1) * v_page_size);
end;
$function$;

create or replace function public.fleet_business_assignments(
  p_page integer default 1,
  p_page_size integer default 20
)
returns table (
  request_id uuid,
  offer_id uuid,
  cargo_type text,
  pickup_location text,
  destination text,
  customer_name text,
  request_status text,
  offer_status text,
  offer_price numeric,
  accepted_price numeric,
  driver_name text,
  driver_phone text,
  vehicle_type text,
  vehicle_plate_number text,
  eta_minutes numeric,
  offer_created_at timestamptz,
  request_created_at timestamptz,
  scheduled_date timestamptz,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_business_id uuid;
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_page_size integer := least(greatest(coalesce(p_page_size, 20), 1), 50);
begin
  if auth.uid() is null then
    raise exception 'Sign in to view fleet assignments' using errcode = '42501';
  end if;

  select b.id into v_business_id
  from public.businesses b
  where b.owner_id = auth.uid() and b.status::text = 'active'
  order by b.created_at desc
  limit 1;

  if v_business_id is null then
    raise exception 'An approved fleet account is required' using errcode = '42501';
  end if;

  return query
  select
    r.id, o.id, r.cargo_type::text, r.pickup_location, r.destination,
    r.customer_name, r.status::text, o.status::text, o.price,
    coalesce(r.accepted_price, case when r.accepted_offer_id = o.id then o.price end),
    coalesce(roster.full_name, o.driver_name),
    coalesce(roster.phone, dp.phone),
    o.vehicle_type::text,
    coalesce(vehicle.plate_number, o.license_plate),
    o.eta_minutes, o.created_at, r.created_at, r.scheduled_date,
    count(*) over() as total_count
  from public.offers o
  join public.transport_requests r on r.id = o.request_id
  left join public.fleet_driver_roster roster
    on roster.business_id = v_business_id and roster.linked_user_id = o.driver_id
  left join public.driver_profiles dp on dp.id = o.driver_profile_id
  left join public.fleet_vehicles vehicle
    on vehicle.business_id = v_business_id
   and (vehicle.assigned_driver_profile_id = o.driver_profile_id
        or vehicle.assigned_driver_id = roster.id)
  where o.is_fleet_assignment is true
    and o.fleet_business_id = v_business_id
  order by o.created_at desc
  limit v_page_size
  offset ((v_page - 1) * v_page_size);
end;
$function$;

revoke all on function public.fleet_available_jobs(integer, integer) from public, anon;
revoke all on function public.fleet_business_assignments(integer, integer) from public, anon;
grant execute on function public.fleet_available_jobs(integer, integer) to authenticated;
grant execute on function public.fleet_business_assignments(integer, integer) to authenticated;
