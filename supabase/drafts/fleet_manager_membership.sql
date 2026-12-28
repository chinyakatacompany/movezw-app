-- DRAFT ONLY — delegated Fleet Management membership.
-- Do not apply to production until the full migration chain is restored and
-- this model is wired into the portal routes/pages and tested end-to-end.
-- This intentionally does NOT add a global user_role value: a driver/customer
-- can be a fleet manager for one business without changing their primary role.

create table if not exists public.fleet_business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invited_email text not null,
  user_id uuid references auth.users(id) on delete set null,
  member_role text not null default 'manager' check (member_role = 'manager'),
  status text not null default 'invited' check (status in ('invited','active','revoked')),
  invited_by uuid not null references auth.users(id),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists fleet_business_members_email_unique
  on public.fleet_business_members (business_id, lower(invited_email));
create unique index if not exists fleet_business_members_user_unique
  on public.fleet_business_members (business_id, user_id)
  where user_id is not null;
create index if not exists fleet_business_members_user_status_idx
  on public.fleet_business_members (user_id, status);

alter table public.fleet_business_members enable row level security;
revoke all on public.fleet_business_members from anon, authenticated;
grant select on public.fleet_business_members to authenticated;

-- This helper is intentionally narrow: it grants operational access only
-- to the owner, an active manager membership, or an existing platform admin.
create or replace function public.fleet_business_access(
  p_business_id uuid,
  p_require_active boolean default true
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.businesses b
    where b.id = p_business_id
      and (
        b.owner_id = (select auth.uid())
        or exists (
          select 1
          from public.fleet_business_members m
          where m.business_id = b.id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
            and m.member_role = 'manager'
        )
        or public.is_admin()
      )
      and (
        not p_require_active
        or b.status::text = 'active'
        or public.is_admin()
      )
  );
$$;

revoke all on function public.fleet_business_access(uuid, boolean) from public, anon;
grant execute on function public.fleet_business_access(uuid, boolean) to authenticated;

-- Invitations are created by the business owner only. An invitee must sign in
-- with the invited email and explicitly accept; email ownership is verified
-- against auth.users, never user-editable profile metadata.
create or replace function public.invite_fleet_manager(
  p_business_id uuid,
  p_email text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation_id uuid;
  v_email text := lower(trim(p_email));
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if v_email is null or v_email !~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if exists (
    select 1 from auth.users u
    join public.profiles p on p.id = u.id
    where lower(u.email) = v_email and p.role::text = 'admin'
  ) then
    raise exception 'Platform administrators cannot be fleet managers';
  end if;
  if not exists (
    select 1 from public.businesses b
    where b.id = p_business_id and b.owner_id = auth.uid()
  ) then
    raise exception 'Only the fleet owner can invite a manager';
  end if;
  if exists (
    select 1 from public.businesses b
    join auth.users u on u.id = b.owner_id
    where b.id = p_business_id and lower(u.email) = v_email
  ) then
    raise exception 'The business owner is already the owner';
  end if;

  insert into public.fleet_business_members
    (business_id, invited_email, invited_by, user_id, status, accepted_at)
  values (p_business_id, v_email, auth.uid(), null, 'invited', null)
  on conflict (business_id, (lower(invited_email)))
  do update set invited_by = excluded.invited_by,
                status = 'invited',
                user_id = null,
                accepted_at = null,
                updated_at = now()
  returning id into v_invitation_id;

  return v_invitation_id;
end;
$$;

create or replace function public.accept_fleet_manager_invitation()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_count integer;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select lower(u.email) into v_email from auth.users u
   where u.id = auth.uid() and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirm the invited email address before accepting'; end if;
  if exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role::text = 'admin'
  ) then
    raise exception 'Platform administrators cannot accept fleet manager invitations';
  end if;

  update public.fleet_business_members m
     set user_id = auth.uid(), status = 'active',
         accepted_at = now(), updated_at = now()
   where lower(m.invited_email) = v_email
     and m.status = 'invited'
     and (m.user_id is null or m.user_id = auth.uid())
     and exists (
       select 1 from public.businesses b
       where b.id = m.business_id and b.status::text = 'active'
     );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

drop function if exists public.my_fleet_businesses();
create function public.my_fleet_businesses()
returns table (
  id uuid,
  owner_id uuid,
  company_name text,
  industry text,
  status text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $
  select b.id, b.owner_id, b.company_name, b.industry, b.status::text, b.created_at
  from public.businesses b
  where b.status::text = 'active'
    and (
      b.owner_id = (select auth.uid())
      or exists (
        select 1 from public.fleet_business_members m
        where m.business_id = b.id
          and m.user_id = (select auth.uid())
          and m.status = 'active'
      )
    )
  order by b.created_at desc;
$;

create or replace function public.my_fleet_manager_invitations()
returns table (
  invitation_id uuid,
  business_id uuid,
  company_name text,
  invited_email text,
  invited_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.business_id, b.company_name, m.invited_email, m.created_at
  from public.fleet_business_members m
  join public.businesses b on b.id = m.business_id
  join auth.users u on lower(u.email) = lower(m.invited_email)
  where u.id = (select auth.uid()) and u.email_confirmed_at is not null
    and m.status = 'invited'
    and b.status::text = 'active';
$$;

create or replace function public.revoke_fleet_manager(
  p_business_id uuid,
  p_member_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update public.fleet_business_members m
     set status = 'revoked', updated_at = now()
   where m.id = p_member_id
     and m.business_id = p_business_id
     and exists (
       select 1 from public.businesses b
       where b.id = p_business_id and b.owner_id = auth.uid()
     );
  return found;
end;
$$;

revoke all on function public.invite_fleet_manager(uuid, text) from public, anon;
revoke all on function public.accept_fleet_manager_invitation() from public, anon;
revoke all on function public.my_fleet_businesses() from public, anon;
revoke all on function public.my_fleet_manager_invitations() from public, anon;
revoke all on function public.revoke_fleet_manager(uuid, uuid) from public, anon;
grant execute on function public.invite_fleet_manager(uuid, text) to authenticated;
grant execute on function public.accept_fleet_manager_invitation() to authenticated;
grant execute on function public.my_fleet_businesses() to authenticated;
grant execute on function public.my_fleet_manager_invitations() to authenticated;
grant execute on function public.revoke_fleet_manager(uuid, uuid) to authenticated;

drop policy if exists fleet_business_members_owner_read on public.fleet_business_members;
create policy fleet_business_members_owner_read
  on public.fleet_business_members for select to authenticated
  using (
    exists (
      select 1 from public.businesses b
      where b.id = fleet_business_members.business_id
        and b.owner_id = (select auth.uid())
    )
  );

-- Existing operational tables can now use the shared access helper. Financial
-- wallet/subscription tables deliberately remain owner/admin-only.
drop policy if exists fleet_vehicles_read on public.fleet_vehicles;
create policy fleet_vehicles_read on public.fleet_vehicles
  for select to authenticated
  using (public.fleet_business_access(business_id, true));

drop policy if exists fleet_vehicles_insert_owner_or_admin on public.fleet_vehicles;
create policy fleet_vehicles_insert_owner_or_admin on public.fleet_vehicles
  for insert to authenticated
  with check (public.fleet_business_access(business_id, true));

drop policy if exists fleet_vehicles_update on public.fleet_vehicles;
create policy fleet_vehicles_update on public.fleet_vehicles
  for update to authenticated
  using (public.fleet_business_access(business_id, true))
  with check (public.fleet_business_access(business_id, true));

-- These policies replace owner-only predicates on the two operational tables.
drop policy if exists fleet_driver_roster_owner_all on public.fleet_driver_roster;
drop policy if exists fleet_driver_roster_read on public.fleet_driver_roster;
create policy fleet_driver_roster_read on public.fleet_driver_roster
  for select to authenticated
  using (public.fleet_business_access(business_id, true));
drop policy if exists fleet_driver_roster_insert on public.fleet_driver_roster;
create policy fleet_driver_roster_insert on public.fleet_driver_roster
  for insert to authenticated
  with check (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_driver_roster.business_id
                  and b.owner_id = fleet_driver_roster.owner_id)
  );
drop policy if exists fleet_driver_roster_update on public.fleet_driver_roster;
create policy fleet_driver_roster_update on public.fleet_driver_roster
  for update to authenticated
  using (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_driver_roster.business_id
                  and b.owner_id = fleet_driver_roster.owner_id)
  )
  with check (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_driver_roster.business_id
                  and b.owner_id = fleet_driver_roster.owner_id)
  );

drop policy if exists fleet_expenses_owner_all on public.fleet_expenses;
drop policy if exists fleet_expenses_read on public.fleet_expenses;
create policy fleet_expenses_read on public.fleet_expenses
  for select to authenticated
  using (public.fleet_business_access(business_id, true));
drop policy if exists fleet_expenses_insert on public.fleet_expenses;
create policy fleet_expenses_insert on public.fleet_expenses
  for insert to authenticated
  with check (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_expenses.business_id
                  and b.owner_id = fleet_expenses.owner_id)
  );
drop policy if exists fleet_expenses_update on public.fleet_expenses;
create policy fleet_expenses_update on public.fleet_expenses
  for update to authenticated
  using (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_expenses.business_id
                  and b.owner_id = fleet_expenses.owner_id)
  )
  with check (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_expenses.business_id
                  and b.owner_id = fleet_expenses.owner_id)
  );

-- Keep the business profile itself owner/admin editable; members are not owners.
drop policy if exists business_read on public.businesses;
create policy business_read on public.businesses
  for select to authenticated
  using (owner_id = (select auth.uid())
         or public.is_admin()
         or exists (
           select 1 from public.fleet_business_members m
           where m.business_id = businesses.id
             and m.user_id = (select auth.uid())
             and m.status = 'active'
         ));


-- The original owner-only "for all" policies are permissive policies. Add a
-- second manager-scoped policy that preserves the business owner's owner_id
-- on records created/edited by a delegated manager.
drop policy if exists fleet_roster_owner_access on public.fleet_driver_roster;
drop policy if exists fleet_roster_manager_access on public.fleet_driver_roster;
drop policy if exists fleet_expenses_owner_access on public.fleet_expenses;
drop policy if exists fleet_expenses_manager_access on public.fleet_expenses;

create policy fleet_roster_business_access on public.fleet_driver_roster
  for all to authenticated
  using (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_driver_roster.business_id
                  and b.owner_id = fleet_driver_roster.owner_id)
  )
  with check (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_driver_roster.business_id
                  and b.owner_id = fleet_driver_roster.owner_id)
  );

create policy fleet_expenses_business_access on public.fleet_expenses
  for all to authenticated
  using (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_expenses.business_id
                  and b.owner_id = fleet_expenses.owner_id)
  )
  with check (
    public.fleet_business_access(business_id, true)
    and exists (select 1 from public.businesses b
                where b.id = fleet_expenses.business_id
                  and b.owner_id = fleet_expenses.owner_id)
  );
