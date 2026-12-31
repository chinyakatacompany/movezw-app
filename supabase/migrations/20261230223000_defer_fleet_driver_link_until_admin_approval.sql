begin;

-- A fleet invitation records the exact fleet before a driver registers.
-- The driver is NOT added to the operational roster until MoveZW approves
-- their submitted identity documents.
alter table public.fleet_driver_roster
  add column if not exists invited_user_id uuid references auth.users(id) on delete set null;

alter table public.fleet_driver_roster
  alter column full_name set default 'Pending driver registration';

create index if not exists fleet_driver_roster_invited_user_idx
  on public.fleet_driver_roster(invited_user_id)
  where invited_user_id is not null;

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

  -- Bind the confirmed applicant to the invitation, but do not activate or
  -- link the operational fleet roster before admin approval.
  update public.fleet_driver_roster r
     set invited_user_id = new.id,
         invite_email = coalesce(r.invite_email, lower(new.email)),
         invite_accepted_at = now(),
         invite_token_hash = null,
         invite_expires_at = null,
         updated_at = now()
   where r.invite_token_hash = v_token_hash
     and r.invite_expires_at > now()
     and (r.invite_email is null or lower(r.invite_email) = lower(new.email))
     and r.invited_user_id is null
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
    raise exception 'Confirm your email address before accepting this fleet invitation.' using errcode = '42501';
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
    and (r.invite_email is null or lower(r.invite_email) = v_email)
    and r.invited_user_id is null
    and r.linked_user_id is null
    and r.status = 'invited'
  for update;

  if not found then
    raise exception 'This fleet invitation is invalid, expired, already used, or belongs to another email address.' using errcode = '22023';
  end if;

  update public.fleet_driver_roster
  set invited_user_id = v_uid,
      invite_email = coalesce(invite_email, v_email),
      invite_accepted_at = now(),
      invite_token_hash = null,
      invite_expires_at = null,
      updated_at = now()
  where id = v_roster.id;

  insert into public.notifications(user_id, type, title, message, link)
  values (v_uid, 'fleet_driver_invitation_accepted', 'Fleet invitation received',
    'Your registration is pending MoveZW driver verification. The fleet will be linked after approval.', '/driver/onboarding');

  return jsonb_build_object('ok', true, 'status', 'awaiting_admin_approval');
end;
$function$;

revoke all on function public.accept_fleet_driver_invitation(text) from public, anon;
grant execute on function public.accept_fleet_driver_invitation(text) to authenticated;

-- Fleet owners can manage their roster but cannot self-link, self-approve,
-- or forge an invitation through direct table writes. Admin/service workflows
-- are the only paths that can change the protected membership fields.
create or replace function public.guard_fleet_driver_roster_membership()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  -- Trusted SECURITY DEFINER functions execute as their owner (postgres),
  -- while direct Data API writes execute as authenticated/anon.
  if current_user not in ('authenticated', 'anon') or public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status := 'invited';
    new.linked_user_id := null;
    new.invited_user_id := null;
    new.invite_token_hash := null;
    new.invite_expires_at := null;
    new.invite_sent_at := null;
    new.invite_accepted_at := null;
  else
    if new.linked_user_id is distinct from old.linked_user_id
       or new.invited_user_id is distinct from old.invited_user_id
       or new.invite_token_hash is distinct from old.invite_token_hash
       or new.invite_expires_at is distinct from old.invite_expires_at
       or new.invite_sent_at is distinct from old.invite_sent_at
       or new.invite_accepted_at is distinct from old.invite_accepted_at then
      raise exception 'Only the secure invitation and MoveZW approval workflows may change fleet membership.'
        using errcode = '42501';
    end if;

    if new.status is distinct from old.status then
      if old.status = 'active' and new.status = 'inactive' then
        null; -- Fleet managers may deactivate an already approved driver.
      elsif old.status = 'inactive' and new.status = 'active'
            and old.linked_user_id is not null
            and exists (
              select 1 from public.driver_profiles d
              where d.user_id = old.linked_user_id
                and d.verification_status::text = 'approved'
            ) then
        null; -- Re-enable only an already verified, linked driver.
      else
        raise exception 'A fleet driver can only be activated after MoveZW Admin approval.'
          using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists guard_fleet_driver_roster_membership on public.fleet_driver_roster;
create trigger guard_fleet_driver_roster_membership
  before insert or update on public.fleet_driver_roster
  for each row execute function public.guard_fleet_driver_roster_membership();

-- Driver accounts may edit their own documents, but never their own
-- verification decision. Service-role admin workflows have auth.uid() IS NULL;
-- signed-in admin actions are separately permitted by is_admin().
create or replace function public.guard_driver_verification_status()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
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

drop trigger if exists guard_driver_verification_status on public.driver_profiles;
create trigger guard_driver_verification_status
  before insert or update of verification_status
  on public.driver_profiles
  for each row execute function public.guard_driver_verification_status();

-- Only an admin-approved driver profile can activate the roster membership.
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
     and nullif(trim(new.profile_picture_url), '') is not null then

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


-- Fleet managers need a clear lifecycle view without treating an applicant as
-- an active fleet driver. The v2 directory exposes the invited applicant's
-- verification state while retaining the original fleet-scoped authorization.
create or replace function public.fleet_business_driver_directory_v2(p_business_id uuid)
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
  invite_accepted_at timestamptz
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
           when dp.verification_status::text = 'rejected' then 'rejected'
           when dp.verification_status::text = 'pending' then 'awaiting_approval'
           when dp.verification_status::text = 'approved' then 'approved'
           when r.invited_user_id is not null and dp.profile_user_id is null then 'registration_pending'
           when r.invite_token_hash is not null then 'invitation_sent'
           else 'invitation_created'
         end,
         r.invite_accepted_at
    from public.fleet_driver_roster r
    left join public.profiles p on p.id = coalesce(r.linked_user_id, r.invited_user_id)
    left join lateral (
      select d.user_id as profile_user_id, d.full_name, d.phone, d.profile_picture_url,
             d.verification_status, d.availability_status, d.completed_jobs, d.rating_avg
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

revoke all on function public.fleet_business_driver_directory_v2(uuid) from public, anon;
grant execute on function public.fleet_business_driver_directory_v2(uuid) to authenticated;

commit;
