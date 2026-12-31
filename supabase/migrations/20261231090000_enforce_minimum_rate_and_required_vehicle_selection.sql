-- Enforce the marketplace floor and require every new customer request to
-- select a vehicle category and carry a measured road distance. Existing
-- legacy requests are not rewritten; new offers against a request without a
-- stored road distance are rejected rather than bypassing the per-km floor.

create or replace function public.enforce_movezw_minimum_rate()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_distance numeric;
  v_minimum numeric;
  v_request_id uuid;
begin
  if tg_table_name = 'transport_requests' then
    if tg_op = 'INSERT' and nullif(btrim(new.vehicle_category), '') is null then
      raise exception 'Select the truck type required for this transport request';
    end if;

    if tg_op = 'INSERT' and (new.road_distance_km is null or new.road_distance_km <= 0) then
      raise exception 'A valid road distance is required before posting this job';
    end if;

    v_distance := new.road_distance_km;
    -- Preserve unrelated updates to legacy rows, but never allow a new job
    -- or a new bid to use an unknown distance to evade the marketplace floor.
    if v_distance is null or v_distance <= 0 then
      return new;
    end if;

    v_minimum := ceil(v_distance * 1.50 * 100) / 100;
    if coalesce(new.budget, 0) < v_minimum then
      raise exception 'The suggested budget must be at least $% ($1.50/km) for this road route',
        to_char(v_minimum, 'FM999999990.00');
    end if;
    return new;
  end if;

  v_request_id := new.request_id;
  select road_distance_km
    into v_distance
    from public.transport_requests
   where id = v_request_id;

  if v_distance is null or v_distance <= 0 then
    raise exception 'This job has no confirmed road distance; bidding is unavailable until the route is verified';
  end if;

  v_minimum := ceil(v_distance * 1.50 * 100) / 100;
  if new.price < v_minimum then
    raise exception 'The bid or counteroffer must be at least $% ($1.50/km) for this road route',
      to_char(v_minimum, 'FM999999990.00');
  end if;
  return new;
end;
$function$;

drop trigger if exists transport_requests_minimum_rate_guard on public.transport_requests;
create trigger transport_requests_minimum_rate_guard
before insert or update of budget, road_distance_km, vehicle_category
on public.transport_requests
for each row execute function public.enforce_movezw_minimum_rate();

drop trigger if exists offers_minimum_rate_guard on public.offers;
create trigger offers_minimum_rate_guard
before insert or update of price, request_id
on public.offers
for each row execute function public.enforce_movezw_minimum_rate();
