-- Make vehicle-size filtering inactive for driver job visibility and alerts.
-- Preserve verification, suspension, expiry, availability and wallet safeguards.
update public.marketplace_settings
set filter_jobs_by_vehicle_size = false, updated_at = now()
where id = 'global';

create or replace function public.driver_eligible_for_job(p_driver uuid, p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.driver_profiles d
    join public.profiles p on p.id = d.user_id
    join public.transport_requests r on r.id = p_request
    where d.user_id = p_driver
      and d.verification_status = 'approved'
      and not coalesce(p.is_suspended, false)
      and p.deleted_at is null
      and d.user_id is distinct from r.customer_id
      and r.status = 'open'
      and r.accepted_driver_id is null
      and now() < coalesce(
        case when r.timing = 'scheduled' then r.scheduled_date end,
        r.created_at
      ) + interval '24 hours'
      and (
        d.availability_status = 'online'
        or exists (
          select 1 from public.return_loads l
          where l.driver_id = p_driver
            and l.status = 'open'
            and l.departure_date >= now() - interval '24 hours'
            and public.job_route_place_matches(l.origin, r.pickup_location)
            and public.job_route_place_matches(l.destination, r.destination)
        )
        or exists (
          select 1 from public.transport_requests active
          where active.accepted_driver_id = p_driver
            and active.status in ('confirmed', 'en_route_pickup', 'collected', 'in_transit')
            and public.job_route_place_matches(active.pickup_location, r.pickup_location)
            and public.job_route_place_matches(active.destination, r.destination)
        )
      )
  );
$function$;
