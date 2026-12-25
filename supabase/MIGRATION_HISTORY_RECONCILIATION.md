# MoveZW Supabase migration history reconciliation

**Status: investigation only — no database changes made.**

## Findings checked on 10 December 2026

- Hosted project: `rtgfckpvddyajkceckll` (`MoveZW-v2`), PostgreSQL 17.6.1.
- Hosted `supabase_migrations.schema_migrations` ledger: **90 entries**, from
  `20260730183838` through `20261202050730`.
- This branch's `supabase/migrations/` directory: **32 SQL files**, from
  `20260906000100` through `20261202000200`.
- The hosted ledger contains 2026-07 and 2026-08 migrations that are absent from
  the repository directory.
- The repository contains 2026-09 migration files, but the hosted ledger has no
  2026-09 versions. The hosted ledger resumes at 2026-10-23. This suggests some
  changes may have been applied manually or recorded under a different version;
  that must be verified against the actual schema and SQL history.
- Two repository files share migration version `20261130000100`:
  `20261130000100_admin_global_job_filter.sql` and
  `20261130000100_driver_job_size_filter_preference.sql`. Migration versions
  must be unique; do not try to push this directory as-is.
- The hosted ledger's latest three entries are
  `20261202043017_restrict_driver_profile_rpc_and_customer_id_listing`,
  `20261202050730_admin_pin_gate`, and the preceding pricing/negotiation
  migrations. The repo contains the admin PIN migration under a different
  version, `20261202000200_admin_pin_gate.sql`.

## Why we have not generated or applied the fleet migration

A new migration appended to the current repository directory would give a
false impression that the earlier schema is reproducible. Blindly running
`db push`, marking missing migrations as applied, renaming versions, or
resetting the hosted migration ledger could re-run or skip important security,
wallet, job, tracking, and admin changes.

The fleet-owner draft in `supabase/drafts/fleet_owner_registration.sql` is
therefore not an active migration. It must be reviewed against a verified
schema baseline first. No SQL was executed against the hosted database.

## Safe reconciliation plan

1. Freeze migration writes while the history is reconciled. Do not use
   `db push`, `migration repair`, `db reset --linked`, or a command that
   marks migrations as applied on the hosted project.
2. In an authenticated maintainer environment, take a read-only schema dump of
   the hosted project and save a backup of its migration ledger. Keep secrets,
   production data, and personal information out of the repository.
3. Compare the dump with every repository migration and with the hosted
   ledger. Identify which repository SQL was applied manually, which changes
   are already represented in the current schema, and whether any migration
   needs an idempotent baseline or a corrected unique version.
4. Establish a clean local baseline from the verified schema, then replay the
   repository's future migrations against a disposable local Supabase stack.
   Validate functions, triggers, policies, extensions, cron dependencies and
   grants; do not import production user data.
5. Only after local reset and test succeeds, create a new uniquely versioned
   fleet-owner migration using `supabase migration new fleet_owner_registration`.
   Review it and run local tests. Applying it to hosted production is a separate
   approval and release step.

## Current safe local test

The `/fleet-demo` page is a development-only UI preview. It is independent of
this database migration work and does not authenticate, read, or write Supabase.
See the Fleet Management local preview section in the root README.
