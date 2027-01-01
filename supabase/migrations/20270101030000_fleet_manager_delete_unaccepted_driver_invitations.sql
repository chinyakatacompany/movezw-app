begin;

-- Fleet managers may remove only invitations that have not been accepted.
-- This never deletes a driver's auth user, profile, linked roster entry,
-- vehicle, offers, jobs, or delivery history.
create or replace function public.fleet_manager_delete_driver_invitation(
  p_roster_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_deleted_id uuid;
begin
  if v_uid is null or public.is_admin() then
    raise exception 'A signed-in fleet manager account is required.'
      using errcode = '42501';
  end if;

  delete from public.fleet_driver_roster r
   using public.businesses b
   where r.id = p_roster_id
     and r.business_id = b.id
     and r.owner_id = v_uid
     and b.owner_id = v_uid
     and b.status::text = 'active'
     and r.status = 'invited'
     and r.linked_user_id is null
     and r.invited_user_id is null
     and r.invite_accepted_at is null
     and not exists (
       select 1
         from public.fleet_vehicles v
        where v.assigned_driver_id = r.id
     )
  returning r.id into v_deleted_id;

  if v_deleted_id is null then
    raise exception 'Only an unaccepted invitation in your active fleet can be deleted. Registered or linked drivers cannot be deleted here.'
      using errcode = '42501';
  end if;

  return jsonb_build_object('ok', true, 'deleted_roster_id', v_deleted_id);
end;
$function$;

revoke all on function public.fleet_manager_delete_driver_invitation(uuid) from public, anon;
grant execute on function public.fleet_manager_delete_driver_invitation(uuid) to authenticated;

commit;
