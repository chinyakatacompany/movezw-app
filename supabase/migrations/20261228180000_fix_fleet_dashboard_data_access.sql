begin;

create or replace function public.fleet_business_jobs(p_business_id uuid)
returns table (
  id uuid,
  cargo_type text,
  pickup_location text,
  destination text,
  status text,
  customer_name text,
  accepted_price numeric,
  budget numeric,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not public.fleet_business_access(p_business_id, true) then
    raise exception 'Approved Fleet Management access is required.' using errcode = '42501';
  end if;

  return query
  select
    r.id,
    r.cargo_type::text,
    r.pickup_location,
    r.destination,
    r.status::text,
    r.customer_name,
    coalesce(r.accepted_price, o.price) as accepted_price,
    r.budget,
    r.created_at
  from public.transport_requests r
  left join public.offers o
    on o.id = r.accepted_offer_id
   and o.is_fleet_assignment is true
   and o.fleet_business_id = p_business_id
  where
    r.fleet_vehicle_id in (
      select v.id from public.fleet_vehicles v where v.business_id = p_business_id
    )
    or o.fleet_business_id = p_business_id
  order by r.created_at desc
  limit 500;
end;
$function$;

revoke all on function public.fleet_business_jobs(uuid) from public, anon;
grant execute on function public.fleet_business_jobs(uuid) to authenticated;

drop policy if exists fleet_driver_roster_select_owner on public.fleet_driver_roster;
create policy fleet_driver_roster_select_owner
on public.fleet_driver_roster for select to authenticated
using (public.fleet_business_access(business_id, false));

drop policy if exists fleet_driver_roster_insert_owner on public.fleet_driver_roster;
create policy fleet_driver_roster_insert_owner
on public.fleet_driver_roster for insert to authenticated
with check (
  owner_id = auth.uid()
  and public.fleet_business_access(business_id, true)
);

drop policy if exists fleet_driver_roster_update_owner on public.fleet_driver_roster;
create policy fleet_driver_roster_update_owner
on public.fleet_driver_roster for update to authenticated
using (public.fleet_business_access(business_id, false))
with check (
  owner_id = auth.uid()
  and public.fleet_business_access(business_id, true)
);

drop policy if exists fleet_driver_roster_delete_owner on public.fleet_driver_roster;
create policy fleet_driver_roster_delete_owner
on public.fleet_driver_roster for delete to authenticated
using (public.fleet_business_access(business_id, false));

commit;