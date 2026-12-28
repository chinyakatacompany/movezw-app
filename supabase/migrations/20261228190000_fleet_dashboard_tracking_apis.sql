-- Additive fleet dashboard and private location APIs. Existing customer/driver tracking remains unchanged.
alter table public.driver_profiles
  add column if not exists location_updated_at timestamptz;

create index if not exists driver_profiles_location_updated_idx
  on public.driver_profiles (location_updated_at desc)
  where latitude is not null and longitude is not null;

create or replace function public.fleet_business_driver_directory(p_business_id uuid)
returns table (
  roster_id uuid,
  full_name text,
  phone text,
  invite_email text,
  roster_status text,
  linked_user_id uuid,
  profile_picture_url text,
  verification_status text,
  availability_status text,
  completed_jobs numeric,
  rating_avg numeric,
  vehicle_id uuid,
  vehicle_label text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.fleet_business_access(p_business_id, true) then
    raise exception 'Not authorized to view this fleet' using errcode = '42501';
  end if;

  return query
  select r.id,
         coalesce(nullif(dp.full_name, ''), nullif(p.full_name, ''), r.full_name),
         coalesce(nullif(dp.phone, ''), nullif(p.phone, ''), r.phone),
         r.invite_email,
         r.status,
         r.linked_user_id,
         dp.profile_picture_url,
         dp.verification_status::text,
         dp.availability_status::text,
         dp.completed_jobs,
         dp.rating_avg,
         v.id,
         case when v.id is null then null else concat_ws(' · ', v.plate_number, v.model) end
    from public.fleet_driver_roster r
    left join public.profiles p on p.id = r.linked_user_id
    left join lateral (
      select d.full_name, d.phone, d.profile_picture_url, d.verification_status,
             d.availability_status, d.completed_jobs, d.rating_avg
        from public.driver_profiles d
       where d.user_id = r.linked_user_id
       order by d.created_at desc
       limit 1
    ) dp on true
    left join lateral (
      select fv.id, fv.plate_number, fv.model
        from public.fleet_vehicles fv
       where fv.business_id = r.business_id
         and fv.assigned_driver_id = r.id
       order by fv.created_at desc
       limit 1
    ) v on true
   where r.business_id = p_business_id
   order by r.created_at desc;
end;
$$;

revoke all on function public.fleet_business_driver_directory(uuid) from public, anon;
grant execute on function public.fleet_business_driver_directory(uuid) to authenticated;

create or replace function public.fleet_live_vehicle_locations(p_business_id uuid)
returns table (
  vehicle_id uuid,
  plate_number text,
  vehicle_type text,
  model text,
  vehicle_status text,
  driver_name text,
  driver_photo_url text,
  latitude double precision,
  longitude double precision,
  last_location_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.fleet_business_access(p_business_id, true) then
    raise exception 'Not authorized to view this fleet' using errcode = '42501';
  end if;

  return query
  select v.id,
         v.plate_number,
         v.vehicle_type::text,
         v.model,
         v.status::text,
         coalesce(nullif(dp.full_name, ''), nullif(p.full_name, ''), r.full_name, v.assigned_driver_name),
         dp.profile_picture_url,
         case when v.status::text = 'active'
                    and permitted.can_share
                    and dp.location_updated_at >= now() - interval '2 minutes'
                    and dp.location_updated_at <= now() + interval '30 seconds'
                    and dp.latitude between -90 and 90
                    and dp.longitude between -180 and 180
              then dp.latitude::double precision else null end,
         case when v.status::text = 'active'
                    and permitted.can_share
                    and dp.location_updated_at >= now() - interval '2 minutes'
                    and dp.location_updated_at <= now() + interval '30 seconds'
                    and dp.latitude between -90 and 90
                    and dp.longitude between -180 and 180
              then dp.longitude::double precision else null end,
         case when v.status::text = 'active'
                    and permitted.can_share
                    and dp.location_updated_at <= now() + interval '30 seconds'
              then dp.location_updated_at else null end
    from public.fleet_vehicles v
    left join public.fleet_driver_roster r
      on r.id = v.assigned_driver_id
     and r.business_id = v.business_id
     and r.status = 'active'
    left join lateral (
      select d.user_id, d.full_name, d.profile_picture_url, d.verification_status,
             d.availability_status, d.latitude, d.longitude, d.location_updated_at
        from public.driver_profiles d
       where d.user_id = r.linked_user_id
       order by d.created_at desc
       limit 1
    ) dp on true
    left join public.profiles p on p.id = dp.user_id
    cross join lateral (
      select coalesce(
        dp.verification_status::text = 'approved'
        and not coalesce(p.is_suspended, false)
        and p.deleted_at is null
        and (
          dp.availability_status::text = 'online'
          or exists (
            select 1
              from public.transport_requests tr
              join public.offers o
                on o.id = tr.accepted_offer_id
               and o.request_id = tr.id
               and o.driver_id = tr.accepted_driver_id
               and o.status::text = 'accepted'
               and o.is_fleet_assignment is true
               and o.fleet_business_id = p_business_id
             where tr.accepted_driver_id = dp.user_id
               and tr.status::text in ('confirmed','en_route_pickup','collected','in_transit')
          )
        ), false
      ) as can_share
    ) permitted
   where v.business_id = p_business_id
   order by v.plate_number;
end;
$$;

revoke all on function public.fleet_live_vehicle_locations(uuid) from public, anon;
grant execute on function public.fleet_live_vehicle_locations(uuid) to authenticated;

create or replace function public.fleet_live_job_tracking(p_business_id uuid)
returns table (
  job_id uuid,
  cargo_type text,
  pickup_location text,
  destination text,
  job_status text,
  accepted_driver_id uuid,
  fleet_vehicle_id uuid,
  vehicle_plate_number text,
  driver_name text,
  driver_photo_url text,
  latitude double precision,
  longitude double precision,
  location_updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.fleet_business_access(p_business_id, true) then
    raise exception 'Not authorized to view this fleet' using errcode = '42501';
  end if;

  return query
  select tr.id,
         tr.cargo_type::text,
         tr.pickup_location,
         tr.destination,
         tr.status::text,
         tr.accepted_driver_id,
         v.id,
         v.plate_number,
         coalesce(nullif(dp.full_name, ''), nullif(p.full_name, ''), r.full_name, 'Fleet driver'),
         dp.profile_picture_url,
         case when permitted.can_share
                    and tr.driver_location_updated_at >= now() - interval '2 minutes'
                    and tr.driver_location_updated_at <= now() + interval '30 seconds'
                    and tr.driver_lat between -90 and 90
                    and tr.driver_lng between -180 and 180
              then tr.driver_lat::double precision else null end,
         case when permitted.can_share
                    and tr.driver_location_updated_at >= now() - interval '2 minutes'
                    and tr.driver_location_updated_at <= now() + interval '30 seconds'
                    and tr.driver_lat between -90 and 90
                    and tr.driver_lng between -180 and 180
              then tr.driver_lng::double precision else null end,
         case when permitted.can_share
                    and tr.driver_location_updated_at <= now() + interval '30 seconds'
              then tr.driver_location_updated_at else null end
    from public.transport_requests tr
    join public.fleet_driver_roster r
      on r.business_id = p_business_id
     and r.linked_user_id = tr.accepted_driver_id
     and r.status = 'active'
    join public.offers o
      on o.id = tr.accepted_offer_id
     and o.request_id = tr.id
     and o.driver_id = tr.accepted_driver_id
     and o.status::text = 'accepted'
     and o.is_fleet_assignment is true
     and o.fleet_business_id = p_business_id
    left join lateral (
      select d.user_id, d.full_name, d.profile_picture_url, d.verification_status
        from public.driver_profiles d
       where d.user_id = tr.accepted_driver_id
       order by d.created_at desc
       limit 1
    ) dp on true
    left join public.profiles p on p.id = tr.accepted_driver_id
    left join public.fleet_vehicles v
      on v.id = tr.fleet_vehicle_id
     and v.business_id = p_business_id
    cross join lateral (
      select coalesce(
        tr.status::text in ('confirmed','en_route_pickup','collected','in_transit')
        and dp.verification_status::text = 'approved'
        and not coalesce(p.is_suspended, false)
        and p.deleted_at is null, false
      ) as can_share
    ) permitted
   where tr.status::text in ('confirmed','en_route_pickup','collected','in_transit')
     and tr.accepted_driver_id is not null
   order by tr.created_at desc;
end;
$$;

revoke all on function public.fleet_live_job_tracking(uuid) from public, anon;
grant execute on function public.fleet_live_job_tracking(uuid) to authenticated;
