begin;

-- Fleet drivers register as people first. Their vehicle is assigned later by
-- the fleet manager, so driver_profiles must support an unassigned vehicle.
alter table public.driver_profiles
  alter column vehicle_type drop not null,
  add column if not exists license_class text,
  add column if not exists defensive_driving_licence_url text;

-- National ID and driver's licence are mandatory for every driver. Ordinary
-- self-registering drivers still need a profile picture; invited fleet drivers
-- are identified by the secure invited_user_id binding and do not need a
-- vehicle or profile picture at registration time.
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
      select 1
      from public.fleet_driver_roster r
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

-- Approval activates the invited fleet roster only after the mandatory
-- identity documents are present. A profile picture is not required for this
-- invited workflow; the manager assigns the truck after approval.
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
     and (
       nullif(trim(new.profile_picture_url), '') is not null
       or exists (
         select 1 from public.fleet_driver_roster r
         where r.invited_user_id = new.user_id
           and r.status = 'invited'
           and r.linked_user_id is null
       )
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

revoke all on function public.activate_approved_fleet_driver() from public, anon, authenticated;
drop trigger if exists activate_approved_fleet_driver on public.driver_profiles;
create trigger activate_approved_fleet_driver
  after insert or update of verification_status, national_id_url, driver_licence_url, profile_picture_url
  on public.driver_profiles
  for each row execute function public.activate_approved_fleet_driver();

commit;
