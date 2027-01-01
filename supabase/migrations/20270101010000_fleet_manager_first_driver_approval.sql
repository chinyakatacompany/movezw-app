begin;

-- Fleet drivers pass through two independent decisions:
-- 1) their own fleet manager reviews and activates the fleet membership;
-- 2) MoveZW Admin independently reviews and can approve or unapprove the driver.
alter table public.driver_profiles
  add column if not exists fleet_manager_approval_status text,
  add column if not exists fleet_manager_reviewed_by uuid references auth.users(id) on delete set null,
  add column if not exists fleet_manager_reviewed_at timestamptz,
  add column if not exists fleet_manager_review_note text,
  add column if not exists admin_unapproved_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.driver_profiles'::regclass
      and conname = 'driver_profiles_fleet_manager_approval_status_check'
  ) then
    alter table public.driver_profiles
      add constraint driver_profiles_fleet_manager_approval_status_check
      check (fleet_manager_approval_status is null
        or fleet_manager_approval_status in ('pending', 'approved', 'rejected'));
  end if;
end;
$$;

-- Existing invited fleet applicants are moved into the first-stage queue.
update public.driver_profiles d
   set fleet_manager_approval_status = 'pending'
 where d.verification_status::text = 'pending'
   and exists (
     select 1 from public.fleet_driver_roster r
     where r.invited_user_id = d.user_id
       and r.status = 'invited'
       and r.linked_user_id is null
   );

-- Let a fleet manager view only the private verification documents of
-- drivers invited into that manager's own active fleet. Applicants and other
-- fleet owners remain unable to read these objects.
drop policy if exists verification_docs_read on storage.objects;
create policy verification_docs_read
  on storage.objects
  for select
  to public
  using (
    bucket_id = 'verification-docs'
    and (
      owner = auth.uid()
      or public.is_admin()
      or exists (
        select 1
          from public.fleet_driver_roster r
          join public.businesses b on b.id = r.business_id
         where r.invited_user_id::text = (storage.foldername(name))[1]
           and r.status = 'invited'
           and r.linked_user_id is null
           and b.owner_id = auth.uid()
           and b.status::text = 'active'
      )
    )
  );

create index if not exists driver_profiles_fleet_manager_review_idx
  on public.driver_profiles(fleet_manager_approval_status, created_at desc)
  where fleet_manager_approval_status is not null;

-- Applicants cannot set or change the fleet manager's decision themselves.
create or replace function public.guard_fleet_manager_approval_fields()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if tg_op = 'INSERT' and (
      new.fleet_manager_approval_status is not null
      or new.fleet_manager_reviewed_by is not null
      or new.fleet_manager_reviewed_at is not null
      or new.fleet_manager_review_note is not null
      or new.admin_unapproved_at is not null
    ) then
      raise exception 'Only the owning fleet manager can submit a fleet driver approval decision.'
        using errcode = '42501';
    elsif tg_op = 'UPDATE' and (
      new.fleet_manager_approval_status is distinct from old.fleet_manager_approval_status
      or new.fleet_manager_reviewed_by is distinct from old.fleet_manager_reviewed_by
      or new.fleet_manager_reviewed_at is distinct from old.fleet_manager_reviewed_at
      or new.fleet_manager_review_note is distinct from old.fleet_manager_review_note
      or new.admin_unapproved_at is distinct from old.admin_unapproved_at
    ) then
      raise exception 'Only the owning fleet manager can submit a fleet driver approval decision.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists guard_fleet_manager_approval_fields on public.driver_profiles;
create trigger guard_fleet_manager_approval_fields
  before insert or update of fleet_manager_approval_status, fleet_manager_reviewed_by,
    fleet_manager_reviewed_at, fleet_manager_review_note
  on public.driver_profiles
  for each row execute function public.guard_fleet_manager_approval_fields();

-- Ensure a fleet invitation gets the two-stage review marker and the full
-- identity/profile-photo set required by the Fleet registration path.
create or replace function public.require_driver_identity_documents()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_fleet_invited boolean := false;
begin
  if auth.uid() is not null then
    v_fleet_invited := exists (
      select 1 from public.fleet_driver_roster r
      where r.invited_user_id = auth.uid()
        and r.status = 'invited'
        and r.linked_user_id is null
    );

    if nullif(trim(new.national_id_url), '') is null
       or nullif(trim(new.driver_licence_url), '') is null then
      raise exception 'A National ID image and driver''s licence image are required before driver onboarding can be submitted.'
        using errcode = '22023';
    end if;

    if v_fleet_invited then
      if nullif(trim(new.license_class), '') is null
         or nullif(trim(new.profile_picture_url), '') is null then
        raise exception 'A licence class and profile picture are required for a fleet driver.'
          using errcode = '22023';
      end if;
      new.fleet_manager_approval_status := coalesce(new.fleet_manager_approval_status, 'pending');
    else
      if nullif(trim(new.profile_picture_url), '') is null then
        raise exception 'A profile picture is required before driver onboarding can be submitted.'
          using errcode = '22023';
      end if;
    end if;
  end if;
  return new;
end;
$function$;

-- A fleet manager can decide only on a driver invited into their own active
-- fleet. Approval activates the roster membership immediately.
create or replace function public.fleet_manager_review_driver(
  p_roster_id uuid,
  p_approve boolean,
  p_review_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_user_id uuid;
  v_profile_id uuid;
  v_status text;
  v_national_id text;
  v_driver_licence text;
  v_profile_photo text;
  v_license_class text;
begin
  if v_uid is null or public.is_admin() or p_approve is null then
    raise exception 'A signed-in fleet manager account is required.' using errcode = '42501';
  end if;

  select r.invited_user_id
    into v_user_id
    from public.fleet_driver_roster r
    join public.businesses b on b.id = r.business_id
   where r.id = p_roster_id
     and r.owner_id = v_uid
     and b.owner_id = v_uid
     and b.status::text = 'active'
     and r.status = 'invited'
     and r.invited_user_id is not null
     and r.linked_user_id is null
   for update of r;

  if v_user_id is null then
    raise exception 'This driver is not awaiting review in your active fleet.' using errcode = '42501';
  end if;

  select d.id, d.verification_status::text, d.national_id_url,
         d.driver_licence_url, d.profile_picture_url, d.license_class
    into v_profile_id, v_status, v_national_id, v_driver_licence, v_profile_photo, v_license_class
    from public.driver_profiles d
   where d.user_id = v_user_id
   order by d.created_at desc
   limit 1
   for update;

  if v_profile_id is null or v_status <> 'pending' then
    raise exception 'The driver has not submitted a pending profile for review.' using errcode = '22023';
  end if;

  if p_approve and (
    nullif(trim(v_national_id), '') is null
    or nullif(trim(v_driver_licence), '') is null
    or nullif(trim(v_profile_photo), '') is null
    or nullif(trim(v_license_class), '') is null
  ) then
    raise exception 'The driver must submit a National ID, driver''s licence and profile picture before approval.' using errcode = '22023';
  end if;

  update public.driver_profiles
     set fleet_manager_approval_status = case when p_approve then 'approved' else 'rejected' end,
         fleet_manager_reviewed_by = v_uid,
         fleet_manager_reviewed_at = now(),
         fleet_manager_review_note = nullif(left(trim(coalesce(p_review_note, '')), 1000), '')
   where id = v_profile_id
     and verification_status::text = 'pending'
     and fleet_manager_approval_status = 'pending';

  if not found then
    raise exception 'The driver review has already been completed. Refresh the driver list.' using errcode = '40001';
  end if;

  -- Fleet-manager approval activates the fleet membership immediately.
  -- MoveZW Admin reviews the documents independently and can later reject
  -- (unapprove) or approve the driver without delaying initial activation.
  if p_approve then
    update public.fleet_driver_roster
       set linked_user_id = v_user_id,
           full_name = coalesce(nullif(trim((select d.full_name from public.driver_profiles d where d.id = v_profile_id)), ''), full_name),
           phone = coalesce(nullif(trim((select d.phone from public.driver_profiles d where d.id = v_profile_id)), ''), phone),
           status = 'active',
           updated_at = now()
     where id = p_roster_id
       and owner_id = v_uid
       and status = 'invited'
       and linked_user_id is null;
    if not found then
      raise exception 'The fleet driver could not be activated. Refresh the roster and try again.' using errcode = '40001';
    end if;
  end if;

  insert into public.notifications(user_id, type, title, message, link)
  values (
    v_user_id,
    'verification',
    case when p_approve then 'Your fleet manager approved your application' else 'Your fleet manager declined your application' end,
    case when p_approve
      then 'Your fleet driver account is now active. MoveZW Admin may review your documents and can approve or pause your driver approval if needed.'
      else coalesce(nullif(trim(p_review_note), ''), 'Contact your fleet manager for details about the decision.')
    end,
    '/driver'
  );

  return jsonb_build_object(
    'ok', true,
    'fleet_manager_approval_status', case when p_approve then 'approved' else 'rejected' end,
    'next_step', case when p_approve then 'active_awaiting_admin_review' else 'rejected_by_fleet' end
  );
end;
$function$;

revoke all on function public.fleet_manager_review_driver(uuid, boolean, text) from public, anon;
grant execute on function public.fleet_manager_review_driver(uuid, boolean, text) to authenticated;

-- Admin controls the independent verification review. Fleet membership is
-- activated by the manager; an Admin rejection/unapproval blocks new jobs.
create or replace function public.guard_driver_verification_status()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.verification_status::text = 'approved'
     and exists (
       select 1 from public.fleet_driver_roster r
       where r.invited_user_id = new.user_id
         and r.status = 'invited'
         and r.linked_user_id is null
     )
     and new.fleet_manager_approval_status is distinct from 'approved' then
    raise exception 'The owning fleet manager must approve this driver before MoveZW Admin can confirm the application.'
      using errcode = '42501';
  end if;

  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if tg_op = 'INSERT' and new.verification_status is distinct from 'pending' then
      raise exception 'Driver verification status is assigned only by MoveZW Admin.'
        using errcode = '42501';
    elsif tg_op = 'UPDATE' and new.verification_status is distinct from old.verification_status then
      raise exception 'Driver verification status is assigned only by MoveZW Admin.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;

-- Keep activation strictly after the final Admin decision.
create or replace function public.activate_approved_fleet_driver()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (auth.uid() is null or public.is_admin())
     and new.verification_status = 'approved'
     and (tg_op = 'INSERT' or old.verification_status is distinct from new.verification_status)
     and nullif(trim(new.national_id_url), '') is not null
     and nullif(trim(new.driver_licence_url), '') is not null
     and nullif(trim(new.profile_picture_url), '') is not null
     and (
       not exists (
         select 1 from public.fleet_driver_roster r
         where r.invited_user_id = new.user_id
       )
       or new.fleet_manager_approval_status = 'approved'
     ) then

    update public.fleet_driver_roster r
       set linked_user_id = new.user_id,
           full_name = coalesce(nullif(trim(new.full_name), ''), r.full_name),
           phone = coalesce(nullif(trim(new.phone), ''), r.phone),
           status = 'active',
           updated_at = now()
     where r.invited_user_id = new.user_id
       and r.linked_user_id is null
       and r.status = 'invited';
  end if;
  return new;
end;
$function$;

drop trigger if exists activate_approved_fleet_driver on public.driver_profiles;
create trigger activate_approved_fleet_driver
  after insert or update of verification_status, national_id_url, driver_licence_url,
    profile_picture_url, fleet_manager_approval_status
  on public.driver_profiles
  for each row execute function public.activate_approved_fleet_driver();

-- New fleet directory shape exposes the first-stage decision only to the
-- owning manager. It does not expose document URLs or other fleets' drivers.
create or replace function public.fleet_business_driver_directory_v3(p_business_id uuid)
returns table(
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
  vehicle_label text,
  invited_user_id uuid,
  application_status text,
  invite_accepted_at timestamptz,
  fleet_manager_approval_status text,
  national_id_url text,
  driver_licence_url text,
  license_class text,
  defensive_driving_licence_url text,
  admin_unapproved_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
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
         case when v.id is null then null else concat_ws(' · ', v.plate_number, v.model) end,
         r.invited_user_id,
         case
           when r.invited_user_id is not null and dp.profile_user_id is null then 'registration_pending'
           when dp.fleet_manager_approval_status = 'rejected' then 'rejected_by_fleet'
           when dp.admin_unapproved_at is not null then 'unapproved_by_admin'
           when dp.fleet_manager_approval_status = 'approved' and dp.verification_status::text = 'pending' then 'active_awaiting_admin_review'
           when dp.fleet_manager_approval_status = 'pending' and dp.profile_user_id is not null then 'awaiting_fleet_approval'
           when dp.verification_status::text = 'rejected' then 'rejected_by_admin'
           when dp.verification_status::text = 'approved' then 'approved'
           when r.invite_token_hash is not null then 'invitation_sent'
           else 'invitation_created'
         end,
         r.invite_accepted_at,
         dp.fleet_manager_approval_status,
         dp.national_id_url,
         dp.driver_licence_url,
         dp.license_class,
         dp.defensive_driving_licence_url,
         dp.admin_unapproved_at
    from public.fleet_driver_roster r
    left join public.profiles p on p.id = coalesce(r.linked_user_id, r.invited_user_id)
    left join lateral (
      select d.user_id as profile_user_id, d.full_name, d.phone, d.profile_picture_url,
             d.verification_status, d.availability_status, d.completed_jobs, d.rating_avg,
             d.fleet_manager_approval_status, d.national_id_url,
             d.driver_licence_url, d.license_class,
             d.defensive_driving_licence_url, d.admin_unapproved_at
        from public.driver_profiles d
       where d.user_id = coalesce(r.linked_user_id, r.invited_user_id)
       order by d.created_at desc limit 1
    ) dp on true
    left join lateral (
      select fv.id, fv.plate_number, fv.model
        from public.fleet_vehicles fv
       where fv.business_id = r.business_id and fv.assigned_driver_id = r.id
       order by fv.created_at desc limit 1
    ) v on true
   where r.business_id = p_business_id
   order by r.created_at desc;
end;
$function$;

revoke all on function public.fleet_business_driver_directory_v3(uuid) from public, anon;
grant execute on function public.fleet_business_driver_directory_v3(uuid) to authenticated;


-- Fleet-manager-approved drivers may work while their Admin review is pending.
-- Admin rejection/unapproval blocks them; ordinary drivers still require Admin approval.
create or replace function public.fleet_eligible_drivers()
returns table(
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
declare v_business_id uuid;
begin
  select b.id into v_business_id
    from public.businesses b
   where b.owner_id = auth.uid() and b.status::text = 'active'
   order by b.created_at desc limit 1;
  if v_business_id is null then
    raise exception 'An approved fleet account is required';
  end if;

  return query
  select r.id, d.id, d.user_id, d.full_name, d.phone, d.vehicle_type::text,
         d.rating_avg, d.completed_jobs, d.availability_status::text
    from public.fleet_driver_roster r
    join public.driver_profiles d on d.user_id = r.linked_user_id
    join public.profiles p on p.id = d.user_id
   where r.business_id = v_business_id
     and r.status = 'active'
     and (
       (d.fleet_manager_approval_status = 'approved' and d.verification_status::text <> 'rejected' and d.admin_unapproved_at is null)
       or (d.fleet_manager_approval_status is null and d.verification_status::text = 'approved' and d.admin_unapproved_at is null)
     )
     and d.availability_status::text = 'online'
     and not coalesce(p.is_suspended, false)
     and p.deleted_at is null;
end;
$function$;

create or replace function public.create_fleet_assignment(
  p_request_id uuid,
  p_roster_id uuid,
  p_price numeric,
  p_eta_minutes integer default null
)
returns public.offers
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
begin
  if auth.uid() is null then raise exception 'Sign in to assign a fleet driver'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Enter a valid price'; end if;

  select * into v_business
    from public.businesses
   where owner_id = auth.uid() and status::text = 'active'
   order by created_at desc limit 1;
  if v_business.id is null then raise exception 'An approved fleet account is required'; end if;

  select * into v_roster
    from public.fleet_driver_roster
   where id = p_roster_id and business_id = v_business.id and status = 'active';
  if v_roster.id is null or v_roster.linked_user_id is null then
    raise exception 'Choose a linked fleet driver';
  end if;

  select * into v_driver
    from public.driver_profiles
   where user_id = v_roster.linked_user_id
     and (
       (fleet_manager_approval_status = 'approved' and verification_status::text <> 'rejected' and admin_unapproved_at is null)
       or (fleet_manager_approval_status is null and verification_status::text = 'approved' and admin_unapproved_at is null)
     )
     and availability_status::text = 'online'
   order by created_at desc limit 1;
  if v_driver.id is null then raise exception 'The selected driver must be approved and online'; end if;

  select * into v_request
    from public.transport_requests
   where id = p_request_id and status::text = 'open'
   for update;
  if v_request.id is null then raise exception 'This job is no longer open'; end if;

  insert into public.offers(
    request_id, customer_id, driver_id, driver_profile_id, driver_name, driver_photo_url,
    verified, vehicle_type, vehicle_name, license_plate, driver_rating, completed_jobs,
    eta_minutes, price, note, status, last_countered_by, is_fleet_assignment,
    fleet_business_id, fleet_business_name
  )
  values(
    v_request.id, v_request.customer_id, v_driver.user_id, v_driver.id, v_driver.full_name,
    coalesce(v_driver.profile_picture_url, ''), true, v_driver.vehicle_type, v_driver.vehicle_name,
    v_driver.license_plate, coalesce(v_driver.rating_avg, 0), coalesce(v_driver.completed_jobs, 0),
    p_eta_minutes, round(p_price, 2), 'Fleet assignment proposed by ' || v_business.company_name,
    'pending', v_driver.user_id, true, v_business.id, v_business.company_name
  )
  returning * into v_offer;

  insert into public.notifications(user_id, type, title, message, link)
  values(
    v_request.customer_id, 'new_offer', 'Fleet assignment proposed',
    v_business.company_name || ' proposed a fleet driver for your transport request.',
    '/customer/request/' || v_request.id
  );
  return v_offer;
end;
$function$;

revoke all on function public.fleet_eligible_drivers() from public, anon;
grant execute on function public.fleet_eligible_drivers() to authenticated;
revoke all on function public.create_fleet_assignment(uuid, uuid, numeric, integer) from public, anon;
grant execute on function public.create_fleet_assignment(uuid, uuid, numeric, integer) to authenticated;

commit;
