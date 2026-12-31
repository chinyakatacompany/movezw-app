begin;

-- A roster invitation is a one-time bearer credential, bound to one exact
-- roster row and invited email. Only its SHA-256 hash is stored.
alter table public.fleet_driver_roster
  add column if not exists invite_token_hash text,
  add column if not exists invite_expires_at timestamptz,
  add column if not exists invite_sent_at timestamptz,
  add column if not exists invite_accepted_at timestamptz;

create unique index if not exists fleet_driver_roster_invite_token_hash_uidx
  on public.fleet_driver_roster(invite_token_hash)
  where invite_token_hash is not null;

create or replace function public.link_fleet_driver_invitation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_token text := new.raw_user_meta_data ->> 'fleet_invite_token';
  v_token_hash text;
begin
  if new.email is null or new.email_confirmed_at is null or nullif(v_token, '') is null then
    return new;
  end if;

  if not exists (
    select 1 from public.account_memberships m
    where m.user_id = new.id and m.role = 'driver'
  ) then
    return new;
  end if;

  v_token_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');

  update public.fleet_driver_roster r
     set linked_user_id = new.id,
         status = 'active',
         invite_accepted_at = now(),
         invite_token_hash = null,
         invite_expires_at = null,
         updated_at = now()
   where r.invite_token_hash = v_token_hash
     and r.invite_expires_at > now()
     and lower(r.invite_email) = lower(new.email)
     and r.linked_user_id is null
     and r.status = 'invited';

  if found then
    update auth.users
       set raw_user_meta_data = raw_user_meta_data - 'fleet_invite_token'
     where id = new.id;
  end if;

  return new;
end;
$function$;

revoke all on function public.link_fleet_driver_invitation() from public, anon, authenticated;
drop trigger if exists zzz_link_fleet_driver_invitation on auth.users;
create trigger zzz_link_fleet_driver_invitation
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.link_fleet_driver_invitation();

-- Existing authenticated accounts accept the emailed token after signing in
-- and adding the Driver membership. The email, membership, expiry and token
-- are all checked server-side; the browser never supplies a fleet or roster ID.
create or replace function public.accept_fleet_driver_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_token_hash text;
  v_roster public.fleet_driver_roster%rowtype;
begin
  if v_uid is null or nullif(trim(p_token), '') is null or length(p_token) > 256 then
    raise exception 'A valid signed-in invitation is required.' using errcode = '42501';
  end if;

  select lower(u.email) into v_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'Confirm the invited email address before accepting this fleet invitation.' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.account_memberships m
    where m.user_id = v_uid and m.role = 'driver'
  ) then
    raise exception 'Add the Driver account to your MoveZW login before accepting this invitation.' using errcode = '42501';
  end if;

  v_token_hash := encode(extensions.digest(convert_to(trim(p_token), 'UTF8'), 'sha256'), 'hex');

  select * into v_roster
  from public.fleet_driver_roster r
  where r.invite_token_hash = v_token_hash
    and r.invite_expires_at > now()
    and lower(r.invite_email) = v_email
    and r.linked_user_id is null
    and r.status = 'invited'
  for update;

  if not found then
    raise exception 'This fleet invitation is invalid, expired, already used, or belongs to another email address.' using errcode = '22023';
  end if;

  update public.fleet_driver_roster
  set linked_user_id = v_uid,
      status = 'active',
      invite_accepted_at = now(),
      invite_token_hash = null,
      invite_expires_at = null,
      updated_at = now()
  where id = v_roster.id;

  insert into public.notifications(user_id, type, title, message, link)
  values (v_uid, 'fleet_driver_invitation_accepted', 'Fleet invitation accepted',
    'Your MoveZW Driver account is now linked to the invited fleet.', '/driver');

  return jsonb_build_object('ok', true, 'business_id', v_roster.business_id, 'roster_id', v_roster.id);
end;
$function$;

revoke all on function public.accept_fleet_driver_invitation(text) from public, anon;
grant execute on function public.accept_fleet_driver_invitation(text) to authenticated;

-- Enforce required driver identity documents for authenticated submissions,
-- including writes that bypass the React form.
create or replace function public.require_driver_identity_documents()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if auth.uid() is not null and (
    nullif(trim(new.national_id_url), '') is null
    or nullif(trim(new.driver_licence_url), '') is null
    or nullif(trim(new.profile_picture_url), '') is null
  ) then
    raise exception 'A National ID image, driver''s licence image, and profile picture are required before driver onboarding can be submitted.'
      using errcode = '22023';
  end if;
  return new;
end;
$function$;

drop trigger if exists require_driver_identity_documents on public.driver_profiles;
create trigger require_driver_identity_documents
  before insert or update of national_id_url, driver_licence_url, profile_picture_url
  on public.driver_profiles
  for each row execute function public.require_driver_identity_documents();

-- A fleet vehicle cannot be created without both images. Updates that only
-- change assignment/status remain compatible with existing vehicles.
create or replace function public.enforce_fleet_vehicle_documents()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_docs_changed boolean := tg_op = 'INSERT'
    or new.photo_path is distinct from old.photo_path
    or new.registration_doc_path is distinct from old.registration_doc_path;
begin
  if v_docs_changed then
    if nullif(trim(new.photo_path), '') is null
       or nullif(trim(new.registration_doc_path), '') is null then
      raise exception 'A vehicle photograph and vehicle registration document are required.'
        using errcode = '22023';
    end if;

    if v_actor is null then
      raise exception 'A signed-in fleet manager is required to register a vehicle.'
        using errcode = '42501';
    end if;

    if not public.is_admin() and not exists (
      select 1 from public.businesses b
      where b.id = new.business_id and b.owner_id = v_actor and b.status = 'active'
    ) then
      raise exception 'You are not authorised to register vehicles for this fleet.'
        using errcode = '42501';
    end if;

    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'documents'
        and o.name = new.photo_path
        and o.owner = v_actor
        and lower(coalesce(o.metadata ->> 'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
    ) then
      raise exception 'Upload a valid vehicle photograph before registering the vehicle.'
        using errcode = '22023';
    end if;

    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'verification-docs'
        and o.name = new.registration_doc_path
        and o.owner = v_actor
        and lower(coalesce(o.metadata ->> 'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
    ) then
      raise exception 'Upload a valid private vehicle registration image before registering the vehicle.'
        using errcode = '22023';
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists enforce_fleet_vehicle_documents on public.fleet_vehicles;
create trigger enforce_fleet_vehicle_documents
  before insert or update of photo_path, registration_doc_path, business_id
  on public.fleet_vehicles
  for each row execute function public.enforce_fleet_vehicle_documents();

-- Private identity/registration uploads must be stored under the uploader's
-- UID folder. Existing root-level objects remain readable under the current
-- owner/admin SELECT policy, but new uploads cannot be placed in another UID.
drop policy if exists verification_docs_insert on storage.objects;
create policy verification_docs_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'verification-docs'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'verification-docs';

commit;
