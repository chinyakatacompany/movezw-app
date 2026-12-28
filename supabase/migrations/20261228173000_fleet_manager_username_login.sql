begin;
alter table public.profiles add column if not exists fleet_username text;
create unique index if not exists profiles_fleet_username_lower_uidx
  on public.profiles (lower(fleet_username))
  where fleet_username is not null;

create or replace function public.set_my_fleet_username(p_username text)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_username text := lower(trim(coalesce(p_username, '')));
begin
  if auth.uid() is null or not public.has_account_role(auth.uid(), 'fleet_owner') then
    raise exception 'A signed-in Fleet Management account is required.' using errcode = '42501';
  end if;
  if v_username !~ '^[a-z0-9][a-z0-9._-]{2,19}$' then
    raise exception 'Username must be 3–20 characters and use only letters, numbers, dots, underscores or hyphens.' using errcode = '22023';
  end if;
  update public.profiles set fleet_username = v_username where id = auth.uid();
  if not found then raise exception 'Your MoveZW profile could not be found.'; end if;
  return v_username;
exception when unique_violation then
  raise exception 'That username is already in use. Please choose another.' using errcode = '23505';
end;
$function$;
revoke all on function public.set_my_fleet_username(text) from public, anon;
grant execute on function public.set_my_fleet_username(text) to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(new.raw_user_meta_data ->> 'role', 'customer');
  v_username text := lower(nullif(trim(new.raw_user_meta_data ->> 'fleet_username'), ''));
begin
  if v_role not in ('customer', 'driver', 'fleet_owner') then
    v_role := 'customer';
  end if;
  if v_role = 'fleet_owner' and v_username is not null
     and v_username !~ '^[a-z0-9][a-z0-9._-]{2,19}$' then
    raise exception 'Invalid Fleet Management username.';
  end if;

  insert into public.profiles(id, full_name, phone, role, fleet_username)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'phone', ''),
    v_role::public.user_role,
    case when v_role = 'fleet_owner' then v_username else null end
  )
  on conflict (id) do nothing;

  insert into public.account_memberships(user_id, role)
  select new.id, v_role
  where not exists (
    select 1 from public.profiles p
    where p.id = new.id and p.role::text = 'admin'
  )
  on conflict (user_id, role) do nothing;

  return new;
end;
$function$;
commit;