begin;

-- Admin-only direct message to a fleet applicant/manager. This uses the
-- existing in-app notifications inbox; it does not expose the notifications
-- insert policy as an admin authorization mechanism.
create or replace function public.send_fleet_manager_message(
  p_business_id uuid,
  p_message text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_business public.businesses;
  v_notification_id uuid;
  v_message text := nullif(trim(p_message), '');
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if v_message is null or char_length(v_message) > 2000 then
    raise exception 'Message must contain between 1 and 2000 characters' using errcode = '22023';
  end if;

  select * into v_business
  from public.businesses
  where id = p_business_id
  for update;

  if v_business.id is null then
    raise exception 'Fleet manager application not found' using errcode = 'P0002';
  end if;
  if v_business.owner_id is null then
    raise exception 'This fleet application has no linked account owner' using errcode = '23502';
  end if;

  insert into public.notifications(user_id, type, title, message, link)
  values (
    v_business.owner_id,
    'fleet_admin_message',
    'Message from MoveZW Admin',
    v_message,
    '/business/pending'
  )
  returning id into v_notification_id;

  return v_notification_id;
end;
$function$;

revoke all on function public.send_fleet_manager_message(uuid, text) from public, anon;
grant execute on function public.send_fleet_manager_message(uuid, text) to authenticated;

-- Notify the applicant automatically whenever an administrator confirms or
-- rejects an application, including the review note where one was supplied.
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
  v_business public.businesses;
  v_note text := nullif(trim(p_review_note), '');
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
  if v_business.status::text <> 'pending' then
    raise exception 'This fleet application has already been reviewed';
  end if;

  update public.businesses
  set status = case when p_approve then 'active' else 'rejected' end,
      review_note = v_note,
      reviewed_by_id = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  where id = p_business_id
  returning * into v_business;

  if v_business.owner_id is not null then
    insert into public.notifications(user_id, type, title, message, link)
    values (
      v_business.owner_id,
      'fleet_application_review',
      case when p_approve then 'Fleet Management approved' else 'Fleet application update' end,
      case
        when p_approve then 'Your Fleet Management application has been approved. You can now access your Fleet Management portal.'
        else 'Your Fleet Management application was not approved at this time.'
      end || case when v_note is not null then E'\n\nAdmin message: ' || v_note else '' end,
      case when p_approve then '/business' else '/business/pending' end
    );
  end if;

  return v_business;
end;
$function$;

revoke all on function public.review_fleet_business(uuid, boolean, text) from public, anon;
grant execute on function public.review_fleet_business(uuid, boolean, text) to authenticated;

commit;
