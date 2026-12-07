-- Restrict the driver-profile RPC to the minimal fields required by the
-- authenticated return-load marketplace, and remove unnecessary customer ID
-- enumeration access for ordinary authenticated users.
begin;

drop function if exists public.fn_driver_public_profiles();

create function public.fn_driver_public_profiles()
returns table (
  id uuid,
  verification_status public.verification_status,
  rating_avg numeric,
  completed_jobs numeric
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    dp.id,
    dp.verification_status,
    dp.rating_avg,
    dp.completed_jobs
  from public.driver_profiles as dp
  where dp.verification_status = 'approved'
    and auth.uid() is not null;
$function$;

revoke all on function public.fn_driver_public_profiles() from public, anon, authenticated;
grant execute on function public.fn_driver_public_profiles() to authenticated, service_role;

revoke all on function public.fn_all_customer_ids() from public, anon, authenticated;

commit;
