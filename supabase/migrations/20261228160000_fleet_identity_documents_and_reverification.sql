begin;

alter table public.businesses
  add column if not exists profile_photo_path text,
  add column if not exists documents_verified_at timestamptz,
  add column if not exists documents_verified_by_id uuid;

-- The status column is a business_status enum. Explicit casts avoid CASE
-- expressions being inferred as text by PostgreSQL.
create or replace function public.enforce_fleet_business_approval()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_resubmission boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.national_id_path is null or new.profile_photo_path is null or new.registration_doc_path is null then
      raise exception 'National ID image, fleet manager selfie, and company registration document are compulsory.'
        using errcode = '22023';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'verification-docs'
        and o.name = new.national_id_path
        and o.owner = new.owner_id
        and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
    ) or not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'verification-docs'
        and o.name = new.profile_photo_path
        and o.owner = new.owner_id
        and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
    ) or not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'verification-docs'
        and o.name = new.registration_doc_path
        and o.owner = new.owner_id
    ) then
      raise exception 'Upload valid National ID and selfie images plus the company registration document before submitting.'
        using errcode = '22023';
    end if;
  end if;

  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if not public.has_account_role(auth.uid(), 'fleet_owner') then
    raise exception 'Only Fleet Management account holders may manage fleet applications.'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.owner_id is distinct from auth.uid() then
      raise exception 'A fleet application must belong to the signed-in owner.'
        using errcode = '42501';
    end if;
    new.status := 'pending'::public.business_status;
  else
    if old.owner_id is distinct from auth.uid()
       or new.owner_id is distinct from old.owner_id then
      raise exception 'You may only update your own fleet application.'
        using errcode = '42501';
    end if;

    v_resubmission := old.status = 'rejected'::public.business_status
      and new.status = 'pending'::public.business_status
      and new.reviewed_by_id is null
      and new.reviewed_at is null
      and new.review_note is null;

    if v_resubmission and (
      new.national_id_path is null or new.profile_photo_path is null or new.registration_doc_path is null
      or not exists (
        select 1 from storage.objects o where o.bucket_id = 'verification-docs'
          and o.name = new.national_id_path and o.owner = new.owner_id
          and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
      )
      or not exists (
        select 1 from storage.objects o where o.bucket_id = 'verification-docs'
          and o.name = new.profile_photo_path and o.owner = new.owner_id
          and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
      )
      or not exists (
        select 1 from storage.objects o where o.bucket_id = 'verification-docs'
          and o.name = new.registration_doc_path and o.owner = new.owner_id
      )
    ) then
      raise exception 'Upload valid National ID and selfie images plus the company registration document before resubmitting.'
        using errcode = '22023';
    end if;

    if (new.status is distinct from old.status and not v_resubmission)
       or (new.reviewed_by_id is distinct from old.reviewed_by_id and not v_resubmission)
       or (new.reviewed_at is distinct from old.reviewed_at and not v_resubmission)
       or (new.documents_verified_at is distinct from old.documents_verified_at)
       or (new.documents_verified_by_id is distinct from old.documents_verified_by_id) then
      raise exception 'Only a MoveZW administrator may change fleet application review or verification status.'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$function$;

-- Replace the old resubmission RPC with a signature that also stores the
-- required selfie path. Only the application owner can reopen a rejected
-- application; approval/review metadata is cleared atomically.
drop function if exists public.resubmit_fleet_business(uuid, text, text, text, text, text, text, text, text, text);

create function public.resubmit_fleet_business(
  p_business_id uuid,
  p_owner_name text,
  p_company_name text,
  p_industry text,
  p_contact_email text,
  p_contact_phone text default null,
  p_address text default null,
  p_tax_id text default null,
  p_national_id_path text default null,
  p_registration_doc_path text default null,
  p_profile_photo_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_business public.businesses%rowtype;
begin
  if v_uid is null or not public.has_account_role(v_uid, 'fleet_owner') then
    raise exception 'A signed-in Fleet Management account is required.'
      using errcode = '42501';
  end if;

  select * into v_business
  from public.businesses
  where id = p_business_id and owner_id = v_uid
  for update;

  if not found then
    raise exception 'Fleet application not found.'
      using errcode = 'P0002';
  end if;

  if v_business.status <> 'rejected'::public.business_status then
    raise exception 'Only rejected fleet applications can be resubmitted.'
      using errcode = '22023';
  end if;

  if nullif(trim(p_owner_name), '') is null
     or nullif(trim(p_company_name), '') is null
     or nullif(trim(p_contact_email), '') is null then
    raise exception 'Owner name, fleet name, and contact email are required.'
      using errcode = '22023';
  end if;

  if p_national_id_path is not null and split_part(p_national_id_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid National ID document path.' using errcode = '42501';
  end if;
  if p_registration_doc_path is not null and split_part(p_registration_doc_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid company registration document path.' using errcode = '42501';
  end if;
  if p_profile_photo_path is not null and split_part(p_profile_photo_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid profile selfie path.' using errcode = '42501';
  end if;
  if p_national_id_path is null or p_registration_doc_path is null or p_profile_photo_path is null then
    raise exception 'Upload a new National ID image, profile selfie, and company registration document before resubmitting.'
      using errcode = '22023';
  end if;
  if not exists (
    select 1 from storage.objects o where o.bucket_id = 'verification-docs'
      and o.name = p_national_id_path and o.owner = v_uid
      and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
  ) or not exists (
    select 1 from storage.objects o where o.bucket_id = 'verification-docs'
      and o.name = p_profile_photo_path and o.owner = v_uid
      and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
  ) or not exists (
    select 1 from storage.objects o where o.bucket_id = 'verification-docs'
      and o.name = p_registration_doc_path and o.owner = v_uid
  ) then
    raise exception 'The uploaded documents could not be verified as belonging to this fleet account.'
      using errcode = '22023';
  end if;

  update public.businesses
  set owner_name = trim(p_owner_name),
      company_name = trim(p_company_name),
      industry = coalesce(nullif(trim(p_industry), ''), 'Logistics')::public.business_industry,
      contact_email = trim(p_contact_email),
      contact_phone = nullif(trim(p_contact_phone), ''),
      address = nullif(trim(p_address), ''),
      tax_id = nullif(trim(p_tax_id), ''),
      national_id_path = coalesce(p_national_id_path, national_id_path),
      registration_doc_path = coalesce(p_registration_doc_path, registration_doc_path),
      profile_photo_path = coalesce(p_profile_photo_path, profile_photo_path),
      status = 'pending'::public.business_status,
      review_note = null,
      reviewed_by_id = null,
      reviewed_at = null,
      documents_verified_at = null,
      documents_verified_by_id = null,
      updated_at = now()
  where id = p_business_id
  returning * into v_business;

  insert into public.notifications(user_id, type, title, message, link)
  select p.id, 'fleet_application_resubmitted', 'Fleet application resubmitted',
    coalesce(nullif(trim(v_business.owner_name), ''), 'A fleet manager') ||
      ' has corrected and resubmitted a Fleet Management application.',
    '/admin/fleet-applications'
  from public.profiles p
  where p.role::text = 'admin'
    and not coalesce(p.is_suspended, false)
    and p.deleted_at is null;

  return jsonb_build_object('id', v_business.id, 'status', v_business.status, 'company_name', v_business.company_name);
end;
$function$;

revoke all on function public.resubmit_fleet_business(uuid, text, text, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.resubmit_fleet_business(uuid, text, text, text, text, text, text, text, text, text, text) to authenticated;

-- Admin can revoke a previously approved fleet manager while documents are
-- unverified. A verified fleet cannot be revoked through this review action.
create or replace function public.review_fleet_business(
  p_business_id uuid,
  p_approve boolean,
  p_review_note text default null
)
returns public.businesses
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_business public.businesses%rowtype;
  v_note text := nullif(trim(p_review_note), '');
  v_title text;
  v_message text;
  v_link text;
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  select * into v_business
  from public.businesses
  where id = p_business_id
  for update;

  if v_business.id is null then
    raise exception 'Fleet application not found';
  end if;

  if p_approve then
    if v_business.status <> 'pending'::public.business_status then
      raise exception 'Only pending fleet applications can be confirmed';
    end if;
    v_business.status := 'active'::public.business_status;
    v_title := 'Fleet Management approved';
    v_message := 'Your Fleet Management application has been approved. Your documents are still awaiting final verification.';
    v_link := '/business';
  else
    if v_business.status = 'active'::public.business_status then
      if v_business.documents_verified_at is not null then
        raise exception 'This fleet manager has completed document verification and can no longer be revoked through this action.';
      end if;
      v_title := 'Fleet Management access revoked';
      v_message := 'MoveZW Admin has revoked your Fleet Management access while your documents are awaiting verification. Please review the admin message and correct or resubmit your details.';
    elsif v_business.status = 'pending'::public.business_status then
      v_title := 'Fleet application update';
      v_message := 'Your Fleet Management application was not approved at this time.';
    else
      raise exception 'Only pending or unverified confirmed fleet managers can be rejected or revoked';
    end if;
    v_business.status := 'rejected'::public.business_status;
    v_link := '/business/pending';
  end if;

  update public.businesses
  set status = v_business.status,
      review_note = v_note,
      reviewed_by_id = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  where id = p_business_id
  returning * into v_business;

  insert into public.notifications(user_id, type, title, message, link)
  values (
    v_business.owner_id,
    'fleet_application_review',
    v_title,
    v_message || case when v_note is not null then E'\n\nAdmin message: ' || v_note else '' end,
    v_link
  );

  return v_business;
end;
$function$;

revoke all on function public.review_fleet_business(uuid, boolean, text) from public, anon;
grant execute on function public.review_fleet_business(uuid, boolean, text) to authenticated;

create or replace function public.verify_fleet_business_documents(p_business_id uuid)
returns public.businesses
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_business public.businesses%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  select * into v_business
  from public.businesses
  where id = p_business_id
  for update;

  if v_business.id is null then
    raise exception 'Fleet application not found';
  end if;
  if v_business.status <> 'active'::public.business_status then
    raise exception 'Only confirmed fleet managers can have documents verified';
  end if;
  if v_business.national_id_path is null
     or v_business.profile_photo_path is null
     or v_business.registration_doc_path is null
     or not exists (
       select 1 from storage.objects o where o.bucket_id = 'verification-docs'
         and o.name = v_business.national_id_path and o.owner = v_business.owner_id
         and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
     )
     or not exists (
       select 1 from storage.objects o where o.bucket_id = 'verification-docs'
         and o.name = v_business.profile_photo_path and o.owner = v_business.owner_id
         and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/png', 'image/webp')
     )
     or not exists (
       select 1 from storage.objects o where o.bucket_id = 'verification-docs'
         and o.name = v_business.registration_doc_path and o.owner = v_business.owner_id
     ) then
    raise exception 'The National ID image, profile selfie, or company registration document is missing or invalid.';
  end if;

  update public.businesses
  set documents_verified_at = now(),
      documents_verified_by_id = auth.uid(),
      updated_at = now()
  where id = p_business_id
  returning * into v_business;

  insert into public.notifications(user_id, type, title, message, link)
  values (
    v_business.owner_id,
    'fleet_documents_verified',
    'Fleet documents verified',
    'MoveZW Admin has verified your Fleet Management identity and company documents.',
    '/business'
  );

  return v_business;
end;
$function$;

revoke all on function public.verify_fleet_business_documents(uuid) from public, anon;
grant execute on function public.verify_fleet_business_documents(uuid) to authenticated;

commit;
