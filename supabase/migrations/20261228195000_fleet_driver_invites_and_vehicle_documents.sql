begin;
alter table public.fleet_vehicles add column if not exists registration_doc_path text;
create or replace function public.link_fleet_driver_invitation()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare
  v_roster_id uuid := nullif(new.raw_user_meta_data ->> 'fleet_roster_id', '')::uuid;
begin
  if new.email is null or new.email_confirmed_at is null or v_roster_id is null then return new; end if;
  if exists (select 1 from public.account_memberships m where m.user_id = new.id and m.role = 'driver') then
    update public.fleet_driver_roster r
       set linked_user_id = new.id, status = 'active', updated_at = now()
     where r.id = v_roster_id
       and lower(r.invite_email) = lower(new.email)
       and r.linked_user_id is null and r.status = 'invited';
  end if;
  return new;
end;
$function$;
revoke all on function public.link_fleet_driver_invitation() from public, anon, authenticated;
drop trigger if exists zzz_link_fleet_driver_invitation on auth.users;
create trigger zzz_link_fleet_driver_invitation after insert or update of email_confirmed_at on auth.users
for each row execute function public.link_fleet_driver_invitation();
commit;
