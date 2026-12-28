-- Keep customer account UUIDs out of the fleet job-board response.
drop function public.fleet_available_jobs(integer, integer);

create function public.fleet_available_jobs(
  p_page integer default 1,
  p_page_size integer default 20
)
returns table (
  id uuid, customer_name text, pickup_location text, destination text,
  cargo_type text, cargo_weight text, cargo_description text, budget numeric,
  timing text, scheduled_date timestamptz, created_at timestamptz,
  vehicle_category text, road_distance_km numeric, total_count bigint
)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  v_business_id uuid;
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_page_size integer := least(greatest(coalesce(p_page_size, 20), 1), 50);
begin
  if auth.uid() is null then
    raise exception 'Sign in to view fleet jobs' using errcode = '42501';
  end if;

  select b.id into v_business_id from public.businesses b
  where b.owner_id = auth.uid() and b.status::text = 'active'
  order by b.created_at desc limit 1;

  if v_business_id is null then
    raise exception 'An approved fleet account is required' using errcode = '42501';
  end if;

  return query
  select r.id, r.customer_name, r.pickup_location, r.destination,
    r.cargo_type::text, r.cargo_weight, r.cargo_description, r.budget,
    r.timing::text, r.scheduled_date, r.created_at, r.vehicle_category,
    r.road_distance_km, count(*) over()
  from public.transport_requests r
  where r.status::text = 'open'
  order by r.created_at desc
  limit v_page_size offset ((v_page - 1) * v_page_size);
end;
$function$;

revoke all on function public.fleet_available_jobs(integer, integer) from public, anon;
grant execute on function public.fleet_available_jobs(integer, integer) to authenticated;
