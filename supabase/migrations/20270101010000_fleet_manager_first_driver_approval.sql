begin;

-- Fleet drivers pass through two independent decisions:
-- 1) their own fleet manager reviews and approves the application;
-- 2) MoveZW Admin performs the final identity/document confirmation.
alter table public.driver_profiles
  add column if not exists fleet_manager_approval_status text,
  add column if not exists fleet_manager_reviewed_by uuid references auth.users(id) on delete set null,
  add column if not exists fleet_manager_reviewed_at timestamptz,
  add column if not exists fleet_manager_review_note text;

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
    ) then
      raise exception 'Only the owning fleet manager can submit a fleet driver approval decision.'
        using errcode = '42501';
    elsif tg_op = 'UPDATE' and (
      new.fleet_manager_approval_status is distinct from old.fleet_manager_approval_status
      or new.fleet_manager_reviewed_by is distinct from old.fleet_manager_reviewed_by
      or new.fleet_manager_reviewed_at is distinct from old.fleet_manager_reviewed_at
      or new.fleet_manager_review_note is distinct from old.fleet_manager_review_note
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
-- fleet. The manager's decision never activates the driver or grants jobs.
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

  insert into public.notifications(user_id, type, title, message, link)
  values (
    v_user_id,
    'verification',
    case when p_approve then 'Your fleet manager approved your application' else 'Your fleet manager declined your application' end,
    case when p_approve
      then 'Your documents have been sent to MoveZW Admin for final confirmation. You cannot receive fleet jobs until Admin approves.'
      else coalesce(nullif(trim(p_review_note), ''), 'Contact your fleet manager for details about the decision.')
    end,
    '/driver'
  );

  return jsonb_build_object(
    'ok', true,
    'fleet_manager_approval_status', case when p_approve then 'approved' else 'rejected' end,
    'next_step', case when p_approve then 'awaiting_admin_confirmation' else 'rejected_by_fleet' end
  );
end;
$function$;

revoke all on function public.fleet_manager_review_driver(uuid, boolean, text) from public, anon;
grant execute on function public.fleet_manager_review_driver(uuid, boolean, text) to authenticated;

-- Admin is the final authority. Even an Admin approval cannot bypass the
-- fleet manager's first-stage approval for an invited fleet driver.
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
  defensive_driving_licence_url text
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
           when dp.fleet_manager_approval_status = 'approved' and dp.verification_status::text = 'pending' then 'awaiting_admin_approval'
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
         dp.defensive_driving_licence_url
    from public.fleet_driver_roster r
    left join public.profiles p on p.id = coalesce(r.linked_user_id, r.invited_user_id)
    left join lateral (
      select d.user_id as profile_user_id, d.full_name, d.phone, d.profile_picture_url,
             d.verification_status, d.availability_status, d.completed_jobs, d.rating_avg,
             d.fleet_manager_approval_status, d.national_id_url,
             d.driver_licence_url, d.license_class,
             d.defensive_driving_licence_url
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

commit;
