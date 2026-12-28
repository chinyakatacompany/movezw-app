begin;

-- A rejected Fleet Management applicant may correct and resubmit the same
-- application. This transition is narrowly limited to rejected -> pending.
create or replace function public.enforce_fleet_business_approval()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_resubmission boolean := false;
begin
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
    new.status := 'pending';
  else
    if old.owner_id is distinct from auth.uid()
       or new.owner_id is distinct from old.owner_id then
      raise exception 'You may only update your own fleet application.'
        using errcode = '42501';
    end if;

    v_resubmission := old.status::text = 'rejected'
      and new.status::text = 'pending'
      and new.reviewed_by_id is null
      and new.reviewed_at is null
      and new.review_note is null;

    if (new.status is distinct from old.status and not v_resubmission)
       or new.reviewed_by_id is distinct from old.reviewed_by_id
          and not v_resubmission
       or new.reviewed_at is distinct from old.reviewed_at
          and not v_resubmission then
      raise exception 'Only a MoveZW administrator may review fleet applications.'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$function$;

create or replace function public.resubmit_fleet_business(
  p_business_id uuid,
  p_owner_name text,
  p_company_name text,
  p_industry text,
  p_contact_email text,
  p_contact_phone text default null,
  p_address text default null,
  p_tax_id text default null,
  p_national_id_path text default null,
  p_registration_doc_path text default null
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

  if v_business.status::text <> 'rejected' then
    raise exception 'Only rejected applications can be resubmitted.'
      using errcode = '22023';
  end if;

  if nullif(trim(p_owner_name), '') is null
     or nullif(trim(p_company_name), '') is null
     or nullif(trim(p_contact_email), '') is null then
    raise exception 'Owner name, fleet name, and contact email are required.'
      using errcode = '22023';
  end if;

  if p_national_id_path is not null
     and split_part(p_national_id_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid national ID document path.'
      using errcode = '42501';
  end if;
  if p_registration_doc_path is not null
     and split_part(p_registration_doc_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid registration document path.'
      using errcode = '42501';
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
      status = 'pending',
      review_note = null,
      reviewed_by_id = null,
      reviewed_at = null,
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

  return jsonb_build_object(
    'id', v_business.id,
    'status', v_business.status,
    'company_name', v_business.company_name
  );
end;
$function$;

revoke all on function public.resubmit_fleet_business(uuid, text, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.resubmit_fleet_business(uuid, text, text, text, text, text, text, text, text, text) to authenticated;

commit;
