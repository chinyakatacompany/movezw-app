-- DRAFT ONLY. Apply only to an isolated local database after its
-- schema baseline has been reconciled with the repository.
-- Keep this separate from functions that cast fleet_owner.
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'fleet_owner';
