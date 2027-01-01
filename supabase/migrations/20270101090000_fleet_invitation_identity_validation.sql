-- Validate a fleet invitation against the currently authenticated identity
-- before Register.jsx adds a Driver membership. This avoids leaving a new
-- portal attached when the invitation is expired, deleted, or belongs to
-- another person.
CREATE OR REPLACE FUNCTION public.validate_fleet_driver_invitation(p_token text, p_phone text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_profile_phone text;
  v_effective_phone text;
  v_roster record;
  v_token_hash text;
  v_invite_phone_digits text;
  v_profile_phone_digits text;
BEGIN
  IF v_uid IS NULL OR nullif(trim(p_token), '') IS NULL OR length(p_token) > 256 THEN
    RAISE EXCEPTION 'Open your personal fleet invitation and sign in to continue.'
      USING errcode = '42501';
  END IF;

  SELECT lower(u.email)
    INTO v_email
    FROM auth.users u
   WHERE u.id = v_uid
     AND u.email_confirmed_at IS NOT NULL;

  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Confirm the email address on this MoveZW login before accepting the fleet invitation.'
      USING errcode = '42501';
  END IF;

  SELECT p.phone
    INTO v_profile_phone
    FROM public.profiles p
   WHERE p.id = v_uid;

  v_effective_phone := coalesce(nullif(v_profile_phone, ''), p_phone);

  v_token_hash := encode(
    extensions.digest(convert_to(trim(p_token), 'UTF8'), 'sha256'),
    'hex'
  );

  SELECT r.id, r.phone, r.invite_email
    INTO v_roster
    FROM public.fleet_driver_roster r
   WHERE r.invite_token_hash = v_token_hash
     AND r.invite_expires_at > now()
     AND r.invited_user_id IS NULL
     AND r.linked_user_id IS NULL
     AND r.status = 'invited';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This fleet invitation is invalid, expired, or has already been used. Ask the fleet manager for a new invitation.'
      USING errcode = '22023';
  END IF;

  IF v_roster.invite_email IS NOT NULL
     AND lower(v_roster.invite_email) <> v_email THEN
    RAISE EXCEPTION 'This invitation was sent to a different email address. Sign in with the invited driver''s email.'
      USING errcode = '42501';
  END IF;

  -- Compare the final nine digits so Zimbabwe local (07...) and international
  -- (+2637...) formats match without accepting a different phone identity.
  IF v_roster.phone IS NOT NULL THEN
    v_invite_phone_digits := right(regexp_replace(v_roster.phone, '[^0-9]', '', 'g'), 9);
    v_profile_phone_digits := right(regexp_replace(coalesce(v_effective_phone, ''), '[^0-9]', '', 'g'), 9);

    IF length(v_invite_phone_digits) <> 9
       OR length(v_profile_phone_digits) <> 9
       OR v_invite_phone_digits <> v_profile_phone_digits THEN
      RAISE EXCEPTION 'This invitation is linked to a different phone number. Sign in with the MoveZW account using the invited phone number, or ask the fleet manager to correct the invitation.'
        USING errcode = '42501';
    END IF;
  END IF;

  RETURN jsonb_build_object('valid', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.validate_fleet_driver_invitation(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_fleet_driver_invitation(text, text) TO authenticated;

-- Keep the final acceptance RPC independently secure: the invitation phone
-- must still match the profile phone at the moment the token is consumed.
CREATE OR REPLACE FUNCTION public.accept_fleet_driver_invitation(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_profile_phone text;
  v_token_hash text;
  v_roster public.fleet_driver_roster%rowtype;
  v_invite_phone_digits text;
  v_profile_phone_digits text;
BEGIN
  IF v_uid IS NULL OR nullif(trim(p_token), '') IS NULL OR length(p_token) > 256 THEN
    RAISE EXCEPTION 'A valid signed-in invitation is required.' USING errcode = '42501';
  END IF;

  SELECT lower(u.email)
    INTO v_email
    FROM auth.users u
   WHERE u.id = v_uid
     AND u.email_confirmed_at IS NOT NULL;

  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Confirm your email address before accepting this fleet invitation.' USING errcode = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.account_memberships m
     WHERE m.user_id = v_uid
       AND m.role = 'driver'
  ) THEN
    RAISE EXCEPTION 'Add the Driver account to your MoveZW login before accepting this invitation.'
      USING errcode = '42501';
  END IF;

  SELECT p.phone
    INTO v_profile_phone
    FROM public.profiles p
   WHERE p.id = v_uid;

  v_token_hash := encode(
    extensions.digest(convert_to(trim(p_token), 'UTF8'), 'sha256'),
    'hex'
  );

  SELECT *
    INTO v_roster
    FROM public.fleet_driver_roster r
   WHERE r.invite_token_hash = v_token_hash
     AND r.invite_expires_at > now()
     AND (r.invite_email IS NULL OR lower(r.invite_email) = v_email)
     AND r.invited_user_id IS NULL
     AND r.linked_user_id IS NULL
     AND r.status = 'invited'
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This fleet invitation is invalid, expired, already used, or belongs to another email address.'
      USING errcode = '22023';
  END IF;

  IF v_roster.phone IS NOT NULL THEN
    v_invite_phone_digits := right(regexp_replace(v_roster.phone, '[^0-9]', '', 'g'), 9);
    v_profile_phone_digits := right(regexp_replace(coalesce(v_profile_phone, ''), '[^0-9]', '', 'g'), 9);

    IF length(v_invite_phone_digits) <> 9
       OR length(v_profile_phone_digits) <> 9
       OR v_invite_phone_digits <> v_profile_phone_digits THEN
      RAISE EXCEPTION 'This invitation is linked to a different phone number. Contact your fleet manager to correct the invitation.'
        USING errcode = '42501';
    END IF;
  END IF;

  UPDATE public.fleet_driver_roster
     SET invited_user_id = v_uid,
         invite_email = coalesce(invite_email, v_email),
         invite_accepted_at = now(),
         invite_token_hash = NULL,
         invite_expires_at = NULL,
         updated_at = now()
   WHERE id = v_roster.id;

  INSERT INTO public.notifications(user_id, type, title, message, link)
  VALUES (
    v_uid,
    'fleet_driver_invitation_accepted',
    'Fleet invitation received',
    'Your registration is pending fleet manager review. Complete your required driver details and documents.',
    '/driver/onboarding'
  );

  RETURN jsonb_build_object('ok', true, 'status', 'awaiting_fleet_manager_review');
END;
$function$;

REVOKE ALL ON FUNCTION public.accept_fleet_driver_invitation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_fleet_driver_invitation(text) TO authenticated;

-- Enforce driver document and profile requirements at the database boundary.
-- The browser form is helpful UX, but direct API requests must not be able to
-- create incomplete driver applications.
CREATE OR REPLACE FUNCTION public.enforce_driver_profile_submission_requirements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_is_fleet_invited_driver boolean := false;
BEGIN
  -- Trusted server-side operations and administrators retain their existing
  -- review/repair workflows. Authenticated drivers cannot bypass validation.
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF nullif(trim(coalesce(NEW.full_name, '')), '') IS NULL
     OR nullif(trim(coalesce(NEW.phone, '')), '') IS NULL
     OR nullif(trim(coalesce(NEW.national_id_url, '')), '') IS NULL
     OR nullif(trim(coalesce(NEW.driver_licence_url, '')), '') IS NULL
     OR nullif(trim(coalesce(NEW.profile_picture_url, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Complete your full name, phone number, National ID, driver''s licence and profile photo before submitting.'
      USING errcode = '23514';
  END IF;

  v_is_fleet_invited_driver := NEW.business_id IS NOT NULL OR EXISTS (
    SELECT 1
      FROM public.fleet_driver_roster r
     WHERE (r.invited_user_id = NEW.user_id OR r.linked_user_id = NEW.user_id)
       AND r.status IN ('invited', 'active')
  );

  IF v_is_fleet_invited_driver THEN
    IF nullif(trim(coalesce(NEW.license_class, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Enter the licence class shown on your driver''s licence before submitting.'
        USING errcode = '23514';
    END IF;
  ELSE
    IF nullif(trim(coalesce(NEW.vehicle_registration_url, '')), '') IS NULL
       OR nullif(trim(coalesce(NEW.vehicle_name, '')), '') IS NULL
       OR nullif(trim(coalesce(NEW.license_plate, '')), '') IS NULL
       OR NEW.vehicle_type IS NULL
       OR NEW.capacity_tonnes IS NULL
       OR NEW.capacity_tonnes <= 0 THEN
      RAISE EXCEPTION 'Complete your vehicle details and upload the vehicle registration document before submitting.'
        USING errcode = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS enforce_driver_profile_submission_requirements
  ON public.driver_profiles;

CREATE TRIGGER enforce_driver_profile_submission_requirements
BEFORE INSERT OR UPDATE OF full_name, phone, national_id_url, driver_licence_url,
  profile_picture_url, vehicle_registration_url, vehicle_type, vehicle_name,
  license_plate, capacity_tonnes, license_class, verification_status
ON public.driver_profiles
FOR EACH ROW
EXECUTE FUNCTION public.enforce_driver_profile_submission_requirements();

REVOKE ALL ON FUNCTION public.enforce_driver_profile_submission_requirements() FROM PUBLIC, anon;
