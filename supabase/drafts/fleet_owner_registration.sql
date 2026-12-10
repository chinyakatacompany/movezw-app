-- DRAFT ONLY — DO NOT APPLY DIRECTLY.
-- This SQL is staged outside supabase/migrations because the repository's
-- migration history does not currently match the production migration ledger.
-- Reconcile the migration baseline, then create a proper migration with:
--   supabase migration new fleet_owner_registration
--
-- Intended effects:
--   1. Add the separate fleet_owner role.
--   2. Persist that role at Auth signup and in ensure_my_profile() recovery.
--   3. Force owner-created business/fleet applications to pending.
--   4. Prevent non-admin owners from changing owner_id or approval status.
--
-- No SECURITY DEFINER function is introduced by this draft. Existing Auth
-- trigger functions retain their current SECURITY DEFINER behaviour and
-- search_path settings; the business approval trigger is SECURITY INVOKER.

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'fleet_owner';

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  INSERT INTO public.profiles (id, full_name, phone, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'phone', ''),
    CASE
      WHEN NEW.raw_user_meta_data ->> 'role' = 'driver'
        THEN 'driver'::public.user_role
      WHEN NEW.raw_user_meta_data ->> 'role' = 'fleet_owner'
        THEN 'fleet_owner'::public.user_role
      ELSE 'customer'::public.user_role
    END
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_my_profile()
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  result public.profiles;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  INSERT INTO public.profiles (id, full_name, phone, role)
  SELECT
    u.id,
    COALESCE(u.raw_user_meta_data ->> 'full_name', ''),
    COALESCE(u.raw_user_meta_data ->> 'phone', ''),
    CASE
      WHEN u.raw_user_meta_data ->> 'role' = 'driver'
        THEN 'driver'::public.user_role
      WHEN u.raw_user_meta_data ->> 'role' = 'fleet_owner'
        THEN 'fleet_owner'::public.user_role
      ELSE 'customer'::public.user_role
    END
  FROM auth.users u
  WHERE u.id = caller_id
  ON CONFLICT (id) DO NOTHING;

  SELECT p.* INTO result
  FROM public.profiles p
  WHERE p.id = caller_id;

  IF result.id IS NULL THEN
    RAISE EXCEPTION 'Unable to create account profile';
  END IF;

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_fleet_business_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
DECLARE
  caller_role public.user_role;
BEGIN
  -- Trusted backend/service-role operations have no end-user auth.uid().
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  SELECT p.role
    INTO caller_role
    FROM public.profiles p
   WHERE p.id = auth.uid();

  IF caller_role IS DISTINCT FROM 'fleet_owner'::public.user_role THEN
    RAISE EXCEPTION 'Only fleet owners may manage fleet applications.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.owner_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'A fleet application must belong to the signed-in owner.'
        USING ERRCODE = '42501';
    END IF;

    -- Never trust a client-supplied status value at account creation.
    NEW.status := 'pending';
  ELSE
    IF OLD.owner_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'You may only update your own fleet application.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
      RAISE EXCEPTION 'A fleet application owner cannot be changed.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Only a MoveZW administrator may change fleet approval status.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_fleet_business_approval ON public.businesses;

CREATE TRIGGER trg_enforce_fleet_business_approval
BEFORE INSERT OR UPDATE ON public.businesses
FOR EACH ROW
EXECUTE FUNCTION public.enforce_fleet_business_approval();

-- Preserve the existing narrow recovery permissions.
REVOKE ALL ON FUNCTION public.ensure_my_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_my_profile() TO authenticated;
