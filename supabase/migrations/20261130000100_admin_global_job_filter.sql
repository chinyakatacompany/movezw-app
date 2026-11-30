-- One administrator-controlled switch for truck-size job filtering.
create table if not exists public.marketplace_settings (
  id text primary key default 'global' check (id = 'global'),
  filter_jobs_by_vehicle_size boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

insert into public.marketplace_settings (id, filter_jobs_by_vehicle_size)
values ('global', false)
on conflict (id) do nothing;

alter table public.marketplace_settings enable row level security;

drop policy if exists "Authenticated users can read marketplace settings" on public.marketplace_settings;
create policy "Authenticated users can read marketplace settings"
  on public.marketplace_settings for select
  to authenticated
  using (true);

drop policy if exists "Admins can update marketplace settings" on public.marketplace_settings;
create policy "Admins can update marketplace settings"
  on public.marketplace_settings for update
  to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));
