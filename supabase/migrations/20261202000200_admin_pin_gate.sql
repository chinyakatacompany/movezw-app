begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.admin_pin_credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.admin_pin_credentials enable row level security;
revoke all on public.admin_pin_credentials from public, anon, authenticated;

create or replace function public.admin_pin_status()
returns boolean language sql security definer set search_path = ''
as $$
  select exists (
    select 1 from public.admin_pin_credentials c
    join public.profiles p on p.id = c.user_id
    where c.user_id = auth.uid() and p.role = 'admin'
  );
$$;

create or replace function public.admin_pin_setup(p_pin text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
  ) then raise exception 'Administrator access required'; end if;
  if p_pin !~ '^[0-9]{6}$' then raise exception 'PIN must contain exactly six digits'; end if;
  insert into public.admin_pin_credentials(user_id,pin_hash)
  values(auth.uid(), extensions.crypt(p_pin, extensions.gen_salt('bf', 12)))
  on conflict (user_id) do nothing;
  if not found then raise exception 'An admin PIN is already configured'; end if;
end;
$$;

create or replace function public.admin_pin_verify(p_pin text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_hash text; v_failures integer; v_locked timestamptz;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
  ) then raise exception 'Administrator access required'; end if;
  select pin_hash, failed_attempts, locked_until into v_hash,v_failures,v_locked
  from public.admin_pin_credentials where user_id = auth.uid() for update;
  if v_hash is null then raise exception 'Admin PIN has not been configured'; end if;
  if v_locked is not null and v_locked > now() then return false; end if;
  if p_pin ~ '^[0-9]{6}$' and extensions.crypt(p_pin,v_hash) = v_hash then
    update public.admin_pin_credentials set failed_attempts=0, locked_until=null, updated_at=now()
    where user_id=auth.uid();
    return true;
  end if;
  v_failures := coalesce(v_failures,0) + 1;
  update public.admin_pin_credentials
  set failed_attempts = case when v_failures >= 5 then 0 else v_failures end,
      locked_until = case when v_failures >= 5 then now() + interval '15 minutes' else null end,
      updated_at=now()
  where user_id=auth.uid();
  return false;
end;
$$;

revoke all on function public.admin_pin_status() from public, anon;
revoke all on function public.admin_pin_setup(text) from public, anon;
revoke all on function public.admin_pin_verify(text) from public, anon;
grant execute on function public.admin_pin_status() to authenticated;
grant execute on function public.admin_pin_setup(text) to authenticated;
grant execute on function public.admin_pin_verify(text) to authenticated;

commit;