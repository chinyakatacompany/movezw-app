begin;

-- Fleet-invited drivers do not need to own or register a truck during onboarding.
alter table public.driver_profiles
  alter column vehicle_type drop not null,
  add column if not exists license_class text,
  add column if not exists defensive_driving_licence_url text;

-- Identify an invitation using the authenticated identity only. The roster
-- itself remains private to the owning fleet; applicants cannot read it.
create or replace function public.is_my_fleet_driver_invitation()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
      from public.fleet_driver_roster r
     where r.invited_user_id = auth.uid()
       and r.status = 'invited'
       and r.linked_user_id is null
  );
$function$;

revoke all on function public.is_my_fleet_driver_invitation() from public, anon;
grant execute on function public.is_my_fleet_driver_invitation() to authenticated;

-- National ID and driver's licence are mandatory. Defensive driving
-- certificate is optional. Profile photo and vehicle registration are not
-- prerequisites for a fleet-invited applicant; vehicle assignment follows
-- successful MoveZW verification.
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

    if v_fleet_invited and nullif(trim(new.license_class), '') is null then
      raise exception 'Enter the licence class shown on your driver''s licence.'
        using errcode = '22023';
    end if;

    if not v_fleet_invited and nullif(trim(new.profile_picture_url), '') is null then
      raise exception 'A profile picture is required before ordinary driver onboarding can be submitted.'
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists require_driver_identity_documents on public.driver_profiles;
create trigger require_driver_identity_documents
  before insert or update of national_id_url, driver_licence_url, profile_picture_url, license_class
  on public.driver_profiles
  for each row execute function public.require_driver_identity_documents();

-- Admin approval links an invited driver to the fleet once the two
-- required identity documents have been verified; a profile photo is not
-- part of this invitation-specific document checklist.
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
     and (nullif(trim(new.profile_picture_url), '') is not null or exists (
       select 1 from public.fleet_driver_roster r
       where r.invited_user_id = new.user_id and r.status = 'invited' and r.linked_user_id is null
     )) then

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

revoke all on function public.activate_approved_fleet_driver() from public, anon, authenticated;
drop trigger if exists activate_approved_fleet_driver on public.driver_profiles;
create trigger activate_approved_fleet_driver
  after insert or update of verification_status, national_id_url, driver_licence_url, profile_picture_url
  on public.driver_profiles
  for each row execute function public.activate_approved_fleet_driver();

commit;
