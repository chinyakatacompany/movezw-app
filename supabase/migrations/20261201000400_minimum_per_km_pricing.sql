begin;

-- Persist the exact road distance calculated when the customer posts a route.
alter table public.transport_requests
  add column if not exists road_distance_km numeric;

-- Enforce the $1.50/km floor in the database whenever a verified road
-- distance is available. This covers direct bids, driver counteroffers,
-- customer counteroffers (through counter_job_offer), and customer budgets.
create or replace function public.enforce_movezw_minimum_rate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_distance numeric;
  v_minimum numeric;
  v_request_id uuid;
begin
  if tg_table_name = 'transport_requests' then
    v_distance := new.road_distance_km;
    if v_distance is null or v_distance <= 0 then
      return new;
    end if;
    v_minimum := ceil(v_distance * 1.50 * 100) / 100;
    if coalesce(new.budget, 0) < v_minimum then
      raise exception 'The suggested budget must be at least $% ($1.50/km) for this road route', to_char(v_minimum, 'FM999999990.00');
    end if;
    return new;
  end if;

  v_request_id := new.request_id;
  select road_distance_km into v_distance
  from public.transport_requests
  where id = v_request_id;

  if v_distance is null or v_distance <= 0 then
    return new;
  end if;

  v_minimum := ceil(v_distance * 1.50 * 100) / 100;
  if new.price < v_minimum then
    raise exception 'The bid or counteroffer must be at least $% ($1.50/km) for this road route', to_char(v_minimum, 'FM999999990.00');
  end if;
  return new;
end;
$$;

drop trigger if exists transport_requests_minimum_rate_guard on public.transport_requests;
create trigger transport_requests_minimum_rate_guard
before insert or update of budget, road_distance_km
on public.transport_requests
for each row execute function public.enforce_movezw_minimum_rate();

drop trigger if exists offers_minimum_rate_guard on public.offers;
create trigger offers_minimum_rate_guard
before insert or update of price, request_id
on public.offers
for each row execute function public.enforce_movezw_minimum_rate();

revoke all on function public.enforce_movezw_minimum_rate() from public, anon, authenticated;

commit;
