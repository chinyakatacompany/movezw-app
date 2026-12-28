import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const userIds = {
  admin: '00000000-0000-4000-8000-000000000001',
  customer: '00000000-0000-4000-8000-000000000002',
  driver: '00000000-0000-4000-8000-000000000003',
  fleetOwner: '00000000-0000-4000-8000-000000000004',
};

async function createFleetDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create schema storage;

    create type public.user_role as enum ('customer', 'driver', 'admin');
    create table auth.users (
      id uuid primary key,
      email text,
      email_confirmed_at timestamptz,
      raw_user_meta_data jsonb not null default '{}'::jsonb
    );
    create function auth.uid() returns uuid
      language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

    create table public.profiles (
      id uuid primary key references auth.users(id),
      full_name text,
      phone text,
      role public.user_role not null default 'customer',
      is_suspended boolean not null default false,
      deleted_at timestamptz
    );
    create function public.is_admin() returns boolean
      language sql stable security definer
      set search_path = public
      as $$ select exists (
        select 1 from public.profiles
        where id = auth.uid() and role::text = 'admin'
      ) $$;

    create table public.businesses (
      id uuid primary key default gen_random_uuid(),
      owner_id uuid not null references auth.users(id),
      created_at timestamptz not null default now()
    );
    create table public.driver_profiles (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references auth.users(id),
      full_name text,
      phone text,
      verification_status text,
      availability_status text,
      vehicle_type text,
      vehicle_name text,
      license_plate text,
      profile_picture_url text,
      rating_avg numeric,
      completed_jobs integer not null default 0,
      created_at timestamptz not null default now()
    );
    create table public.transport_requests (
      id uuid primary key default gen_random_uuid(),
      customer_id uuid,
      customer_name text,
      pickup_location text,
      destination text,
      cargo_type text,
      cargo_weight text,
      cargo_description text,
      budget numeric,
      timing text,
      scheduled_date timestamptz,
      created_at timestamptz not null default now(),
      status text not null default 'open',
      accepted_offer_id uuid,
      accepted_price numeric
    );
    create table public.offers (
      id uuid primary key default gen_random_uuid(),
      request_id uuid references public.transport_requests(id),
      customer_id uuid,
      driver_id uuid,
      driver_profile_id uuid,
      driver_name text,
      driver_photo_url text,
      verified boolean,
      vehicle_type text,
      vehicle_name text,
      license_plate text,
      driver_rating numeric,
      completed_jobs integer,
      eta_minutes integer,
      price numeric,
      note text,
      status text,
      last_countered_by uuid,
      created_at timestamptz not null default now()
    );
    create table public.notifications (
      id uuid primary key default gen_random_uuid(),
      user_id uuid,
      type text,
      title text,
      message text,
      link text,
      created_at timestamptz not null default now()
    );

    create table storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text not null,
      name text not null
    );
    alter table storage.objects enable row level security;

    grant usage on schema public, auth, storage to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    grant select, insert, update, delete on public.businesses,
      public.profiles, public.driver_profiles, public.transport_requests,
      public.offers, public.notifications, storage.objects to authenticated;
    grant select, insert, update, delete on storage.objects to anon;
  `);

  const identities = [
    [userIds.admin, 'admin', 'admin@example.test'],
    [userIds.customer, 'customer', 'customer@example.test'],
    [userIds.driver, 'driver', 'driver@example.test'],
    [userIds.fleetOwner, 'fleet_owner', 'fleet@example.test'],
  ];
  for (const [id, role, email] of identities) {
    await db.query(
      'insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), $3)',
      [id, email, { role, full_name: role }],
    );
    if (role !== 'fleet_owner') {
      await db.query(
        'insert into public.profiles(id, role, full_name) values ($1, $2, $3)',
        [id, role, role],
      );
    }
  }
  await db.query(
    'insert into public.driver_profiles(user_id, full_name, verification_status, availability_status, vehicle_type, vehicle_name, license_plate, rating_avg) values ($1, $2, $3, $4, $5, $6, $7, $8)',
    [userIds.driver, 'Fleet Driver', 'approved', 'online', 'Truck', 'Isuzu', 'ABC 1234', 4.8],
  );
  await db.query(
    'insert into public.transport_requests(id, customer_id, customer_name, pickup_location, destination, cargo_type, cargo_weight, cargo_description, budget, timing) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
    [
      '00000000-0000-4000-8000-000000000010',
      userIds.customer,
      'Customer',
      'Harare',
      'Bulawayo',
      'Furniture',
      '1 tonne',
      'Household goods',
      120,
      'Now',
    ],
  );

  const enumSql = await readFile(
    new URL('../drafts/fleet_owner_registration_01_enum.sql', import.meta.url),
    'utf8',
  );
  const schemaSql = await readFile(
    new URL('../drafts/fleet_management_03_schema.sql', import.meta.url),
    'utf8',
  );
  const functionsSql = await readFile(
    new URL('../drafts/fleet_owner_registration_02_functions.sql', import.meta.url),
    'utf8',
  );
  const liveFixesSql = await readFile(
    new URL('../drafts/fleet_management_live_fixes.sql', import.meta.url),
    'utf8',
  );
  const managerMembershipSql = await readFile(
    new URL('../drafts/fleet_manager_membership.sql', import.meta.url),
    'utf8',
  );
  await db.exec(enumSql);
  await db.exec(schemaSql);
  await db.exec(functionsSql);
  await db.exec(liveFixesSql);
  await db.exec(managerMembershipSql);
  return db;
}

async function authenticateAs(db, id) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec('set role authenticated');
}

test('fleet registration preserves existing roles and requires administrator approval', async () => {
  const db = await createFleetDb();
  try {
    const newFleetOwner = '00000000-0000-4000-8000-000000000011';
    await db.exec(`
      create trigger test_handle_new_user
      after insert on auth.users
      for each row execute function public.handle_new_user();
    `);
    await db.query(
      'insert into auth.users(id, email, raw_user_meta_data) values ($1, $2, $3)',
      [newFleetOwner, 'newfleet@example.test', { role: 'fleet_owner', full_name: 'New Fleet' }],
    );

    const profiles = (await db.query('select id, role::text as role from public.profiles order by id')).rows;
    assert.equal(profiles.find((profile) => profile.id === userIds.customer).role, 'customer');
    assert.equal(profiles.find((profile) => profile.id === userIds.driver).role, 'driver');
    assert.equal(profiles.find((profile) => profile.id === newFleetOwner).role, 'fleet_owner');

    await authenticateAs(db, newFleetOwner);
    const inserted = (await db.query(
      `insert into public.businesses(owner_id, company_name, contact_email, status)
       values ($1, 'New Fleet Ltd', 'newfleet@example.test', 'active')
       returning id, status`,
      [newFleetOwner],
    )).rows[0];
    assert.equal(inserted.status, 'pending', 'client-provided approval status is ignored');
    await assert.rejects(
      db.query('update public.businesses set status = $1 where id = $2', ['active', inserted.id]),
      /Only a MoveZW administrator may change fleet approval status/,
    );

    await authenticateAs(db, userIds.admin);
    const approved = (await db.query(
      'select * from public.review_fleet_business($1, true, $2)',
      [inserted.id, 'Documents checked'],
    )).rows[0];
    assert.equal(approved.status, 'active');
    assert.equal(approved.review_note, 'Documents checked');

    await authenticateAs(db, userIds.customer);
    await assert.rejects(
      db.query('select public.review_fleet_business($1, true, null)', [inserted.id]),
      /Administrator access required/,
    );
  } finally {
    await db.close();
  }
});

test('approved fleets can link verified drivers, create assignments, and reconcile top-ups', async () => {
  const db = await createFleetDb();
  try {
    await db.query(
      `insert into public.businesses(owner_id, company_name, contact_email, status)
       values ($1, 'Move Fleet', 'fleet@example.test', 'active')`,
      [userIds.fleetOwner],
    );
    const businessId = (await db.query(
      'select id from public.businesses where owner_id = $1',
      [userIds.fleetOwner],
    )).rows[0].id;

    await authenticateAs(db, userIds.fleetOwner);
    const roster = (await db.query(
      `insert into public.fleet_driver_roster(business_id, owner_id, full_name, invite_email, vehicle_type, status)
       values ($1, $2, 'Fleet Driver', 'driver@example.test', 'Truck', 'active')
       returning id`,
      [businessId, userIds.fleetOwner],
    )).rows[0];
    const linked = (await db.query(
      'select linked_user_id, status from public.fleet_driver_roster where id = $1',
      [roster.id],
    )).rows[0];
    assert.equal(linked.linked_user_id, userIds.driver);
    assert.equal(linked.status, 'active', 'approved driver invite is linked automatically');

    const jobId = '00000000-0000-4000-8000-000000000010';
    const openJobs = await db.query('select * from public.fleet_open_jobs()');
    assert.equal(openJobs.rows.some((job) => job.id === jobId), true);

    const offer = (await db.query(
      'select * from public.create_fleet_assignment($1, $2, $3, $4)',
      [jobId, roster.id, 100, 45],
    )).rows[0];
    assert.equal(offer.is_fleet_assignment, true);
    assert.equal(offer.fleet_business_id, businessId);
    assert.equal(offer.driver_id, userIds.driver);
    assert.equal((await db.query(
      "select count(*)::int as count from public.notifications where user_id = $1 and type = 'new_offer'",
      [userIds.customer],
    )).rows[0].count, 1);

    const topUp = (await db.query(
      'select * from public.request_fleet_top_up($1, $2, $3)',
      [25, '+263771234567', 'PAYMENT-REF-01'],
    )).rows[0];
    assert.equal(topUp.status, 'pending');
    await authenticateAs(db, userIds.admin);
    await db.query(
      'select public.review_fleet_top_up($1, true, $2)',
      [topUp.id, 'Payment confirmed'],
    );
    await assert.rejects(
      db.query('select public.update_fleet_subscription_settings(true, $1, $2, $3)', [0.6, 0.08, 5]),
      /Subscription rate must be between 0% and 50%/,
    );
    await assert.rejects(
      db.query('select public.update_fleet_subscription_settings(true, $1, $2, $3)', [0.1, 0.6, 5]),
      /Fleet commission rate must be between 0% and 50%/,
    );
    await db.query(
      'select public.update_fleet_subscription_settings(true, $1, $2, $3)',
      [0.1, 0.08, 5],
    );
    const wallet = (await db.query(
      'select balance, total_top_up from public.fleet_subscriptions where business_id = $1',
      [businessId],
    )).rows[0];
    assert.equal(Number(wallet.balance), 25);
    assert.equal(Number(wallet.total_top_up), 25);

    await db.exec('reset role');
    await db.query(
      'update public.transport_requests set accepted_offer_id = $1, accepted_price = 100, status = $2 where id = $3',
      [offer.id, 'completed', jobId],
    );
    await db.query(
      'update public.transport_requests set status = $1 where id = $2',
      ['completed', jobId],
    );
    const charged = (await db.query(
      'select balance, total_deductions from public.fleet_subscriptions where business_id = $1',
      [businessId],
    )).rows[0];
    assert.equal(Number(charged.balance), 24.2);
    assert.equal(Number(charged.total_deductions), 0.8);
    assert.equal((await db.query(
      "select count(*)::int as count from public.fleet_subscription_transactions where type = 'deduction'",
    )).rows[0].count, 1, 'repeated completion does not charge the same job twice');
  } finally {
    await db.close();
  }
});


test('fleet wallet balance gates job discovery and assignment only while subscriptions are enabled', async () => {
  const db = await createFleetDb();
  try {
    const businessId = (await db.query(
      `insert into public.businesses(owner_id, company_name, contact_email, status)
       values ($1, 'Wallet Gate Fleet', 'fleet@example.test', 'active')
       returning id`,
      [userIds.fleetOwner],
    )).rows[0].id;
    await db.query(
      'insert into public.fleet_subscriptions(business_id, owner_id, balance) values ($1, $2, 0)',
      [businessId, userIds.fleetOwner],
    );
    await authenticateAs(db, userIds.admin);
    await db.query(
      'select public.update_fleet_subscription_settings(true, $1, $2, $3)',
      [0.1, 0.08, 5],
    );

    await authenticateAs(db, userIds.fleetOwner);
    const roster = (await db.query(
      `insert into public.fleet_driver_roster(business_id, owner_id, full_name, invite_email, vehicle_type, status)
       values ($1, $2, 'Fleet Driver', 'driver@example.test', 'Truck', 'active')
       returning id`,
      [businessId, userIds.fleetOwner],
    )).rows[0];

    assert.equal((await db.query('select * from public.fleet_open_jobs()')).rows.length, 0);
    await assert.rejects(
      db.query(
        'select * from public.create_fleet_assignment($1, $2, $3, $4)',
        ['00000000-0000-4000-8000-000000000010', roster.id, 100, 45],
      ),
      /wallet is empty/i,
    );

    await db.exec('reset role');
    await db.query(
      'select public.update_fleet_subscription_settings(false, $1, $2, $3)',
      [0.1, 0.08, 5],
    );
    await authenticateAs(db, userIds.fleetOwner);
    assert.equal((await db.query('select * from public.fleet_open_jobs()')).rows.length, 1);
  } finally {
    await db.close();
  }
});


test('delegated fleet managers retain their driver role and receive only business-scoped access', async () => {
  const db = await createFleetDb();
  try {
    const businessId = (await db.query(
      "insert into public.businesses(owner_id, company_name, contact_email, status) values ($1, 'Owner Fleet', 'fleet@example.test', 'active') returning id",
      [userIds.fleetOwner],
    )).rows[0].id;

    await authenticateAs(db, userIds.fleetOwner);
    const invitationId = (await db.query(
      'select public.invite_fleet_manager($1, $2) as id',
      [businessId, 'driver@example.test'],
    )).rows[0].id;
    assert.ok(invitationId);

    await authenticateAs(db, userIds.driver);
    const pending = await db.query('select * from public.my_fleet_manager_invitations()');
    assert.equal(pending.rows.length, 1);
    assert.equal(pending.rows[0].business_id, businessId);

    const accepted = (await db.query('select public.accept_fleet_manager_invitation() as count')).rows[0].count;
    assert.equal(accepted, 1);
    assert.equal((await db.query('select public.fleet_business_access($1, true) as allowed', [businessId])).rows[0].allowed, true);
    assert.equal((await db.query('select count(*)::int as count from public.my_fleet_businesses()')).rows[0].count, 1);
    assert.equal((await db.query('select role::text as role from public.profiles where id = $1', [userIds.driver])).rows[0].role, 'driver');

    const roster = (await db.query(
      "insert into public.fleet_driver_roster(business_id, owner_id, full_name, invite_email, vehicle_type, status) values ($1, $2, 'Driver Manager Test', 'driver@example.test', 'Truck', 'active') returning id",
      [businessId, userIds.fleetOwner],
    )).rows[0];
    assert.ok(roster.id);
    assert.equal((await db.query('select count(*)::int as count from public.fleet_eligible_drivers()')).rows[0].count, 1);
    await assert.rejects(
      db.query('select public.invite_fleet_manager($1, $2)', [businessId, 'another@example.test']),
      /Only the fleet owner can invite a manager/,
    );

    await assert.rejects(
      db.query('select public.invite_fleet_manager($1, $2)', [businessId, 'admin@example.test']),
      /Platform administrators cannot be fleet managers/,
    );

    await authenticateAs(db, userIds.fleetOwner);
    await db.query('select public.revoke_fleet_manager($1, $2)', [businessId, invitationId]);
    await authenticateAs(db, userIds.driver);
    assert.equal((await db.query('select public.fleet_business_access($1, true) as allowed', [businessId])).rows[0].allowed, false);
    assert.equal((await db.query('select count(*)::int as count from public.my_fleet_businesses()')).rows[0].count, 0);
  } finally {
    await db.close();
  }
});
