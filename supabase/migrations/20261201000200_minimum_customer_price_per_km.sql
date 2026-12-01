-- Enforce a minimum customer-entered transport-request budget of USD 1.50
-- per kilometre of the complete OSRM road route (including intermediate stops).
-- The client stores the route distance rounded UP to 0.001 km; the database
-- independently enforces the corresponding whole-dollar minimum on every insert
-- and whenever either the budget or stored route distance is changed.

alter table public.transport_requests
  add column if not exists route_distance_km numeric(12, 3);

create or replace function public.enforce_transport_request_minimum_budget()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  minimum_budget numeric;
begin
  if new.route_distance_km is null or new.route_distance_km <= 0 then
    raise exception using
      errcode = '23514',
      message = 'A complete road distance is required before a transport request can be posted.';
  end if;

  minimum_budget := ceil(new.route_distance_km * 1.50 - 0.000000001);

  if new.budget is null or new.budget < minimum_budget then
    raise exception using
      errcode = '23514',
      message = format(
        'The minimum customer budget is $%s at $1.50 per kilometre for this route.',
        minimum_budget
      );
  end if;

  return new;
end;
$$;

drop trigger if exists transport_requests_minimum_budget on public.transport_requests;

create trigger transport_requests_minimum_budget
before insert or update of budget, route_distance_km
on public.transport_requests
for each row
execute function public.enforce_transport_request_minimum_budget();
