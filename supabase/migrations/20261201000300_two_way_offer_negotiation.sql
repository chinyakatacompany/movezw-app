begin;

alter table public.offers
  add column if not exists last_countered_by uuid references public.profiles(id),
  add column if not exists last_countered_at timestamptz;

-- Existing offers were originally made by the driver, so the customer gets
-- the first opportunity to accept or counter them.
update public.offers
set last_countered_by = driver_id,
    last_countered_at = coalesce(last_countered_at, created_at)
where last_countered_by is null and status = 'pending';

create or replace function public.counter_job_offer(
  p_offer_id uuid,
  p_price numeric,
  p_eta_minutes integer default null,
  p_note text default null
) returns public.offers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.offers;
  v_request public.transport_requests;
  v_recipient uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to negotiate this offer'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Enter a valid price'; end if;
  if p_eta_minutes is not null and p_eta_minutes <= 0 then raise exception 'Enter a valid arrival time'; end if;

  select * into v_offer from public.offers where id = p_offer_id;
  if v_offer.id is null then raise exception 'Offer not found'; end if;
  select * into v_request from public.transport_requests where id = v_offer.request_id for update;
  if v_request.id is null or v_request.status <> 'open' then raise exception 'This job is no longer open'; end if;
  select * into v_offer from public.offers where id = p_offer_id for update;
  if v_offer.status <> 'pending' then raise exception 'This offer is no longer available'; end if;

  if auth.uid() = v_request.customer_id then
    if v_offer.last_countered_by = v_request.customer_id then
      raise exception 'Your counteroffer is already with the driver';
    end if;
    v_recipient := v_offer.driver_id;
  elsif auth.uid() = v_offer.driver_id then
    if v_offer.last_countered_by is distinct from v_request.customer_id then
      raise exception 'Please wait for the customer to respond before sending another counteroffer';
    end if;
    v_recipient := v_request.customer_id;
  else
    raise exception 'Only this job''s customer and bidding driver can negotiate';
  end if;

  update public.offers
  set price = round(p_price, 2),
      eta_minutes = coalesce(p_eta_minutes, eta_minutes),
      note = coalesce(p_note, note),
      last_countered_by = auth.uid(),
      last_countered_at = now()
  where id = p_offer_id
  returning * into v_offer;

  insert into public.notifications(user_id, type, title, message, link)
  values (
    v_recipient,
    'offer_countered',
    'New price counteroffer',
    case when auth.uid() = v_request.customer_id
      then 'The customer has proposed ' || to_char(v_offer.price, 'FM$999999990.00') || '. Review and respond.'
      else coalesce(v_offer.driver_name, 'Your driver') || ' has proposed ' || to_char(v_offer.price, 'FM$999999990.00') || '. Review and respond.'
    end,
    case when v_recipient = v_request.customer_id then '/customer/request/' else '/driver/job/' end || v_request.id
  );

  return v_offer;
end;
$$;

revoke all on function public.counter_job_offer(uuid, numeric, integer, text) from public, anon;
grant execute on function public.counter_job_offer(uuid, numeric, integer, text) to authenticated;

create or replace function public.fn_accept_offer(p_offer_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_offer offers;
  v_request transport_requests;
  v_cfg commission_config;
  v_wallet wallets;
  v_commission numeric := 0;
  v_actor_label text;
begin
  select * into v_offer from offers where id = p_offer_id;
  if v_offer.id is null then raise exception 'Offer not found'; end if;
  if v_offer.status is distinct from 'pending' then raise exception 'This offer is no longer available'; end if;

  select * into v_request from transport_requests where id = v_offer.request_id for update;
  if v_request.id is null then raise exception 'Request not found'; end if;

  if auth.uid() = v_request.customer_id then
    if v_offer.last_countered_by = v_request.customer_id then
      raise exception 'Wait for the driver to respond to your counteroffer';
    end if;
    v_actor_label := 'Customer';
  elsif auth.uid() = v_offer.driver_id then
    if v_offer.last_countered_by is distinct from v_request.customer_id then
      raise exception 'The customer has not sent a counteroffer for you to accept';
    end if;
    v_actor_label := 'Driver';
  elsif not is_admin() then
    raise exception 'Not authorized';
  else
    v_actor_label := 'Admin';
  end if;

  if v_request.status is distinct from 'open' then raise exception 'This request is no longer open'; end if;

  select * into v_offer from offers where id = p_offer_id for update;
  if v_offer.status is distinct from 'pending' then raise exception 'This offer is no longer available'; end if;

  select * into v_cfg from commission_config limit 1;
  if not coalesce(v_cfg.wallet_paused, false) then
    v_commission := round(coalesce(v_offer.price, 0) * coalesce(v_cfg.rate, 0.1), 2);
    if v_commission > 0 then
      select * into v_wallet from wallets where user_id = v_offer.driver_id limit 1 for update;
      if v_wallet.id is null then
        insert into wallets (user_id, balance, pending, currency, total_earned, total_commission, total_paid_out)
        values (v_offer.driver_id, 0, 0, 'USD', 0, 0, 0)
        returning * into v_wallet;
      end if;
      if coalesce(v_wallet.balance, 0) < coalesce(v_cfg.low_balance_threshold, 5) then
        raise exception 'This driver''s wallet balance is too low to accept new jobs right now.';
      end if;
      insert into transactions (wallet_id, user_id, type, amount, direction, status, method, gateway, request_id, note)
      values (v_wallet.id, v_offer.driver_id, 'commission', v_commission, 'out', 'completed', 'wallet', 'platform', v_request.id,
              'Commission (' || round(coalesce(v_cfg.rate, 0.1) * 100) || '%) reserved on acceptance for ' || coalesce(v_request.cargo_type::text, 'delivery'));
      update wallets
      set balance = round(coalesce(balance, 0) - v_commission, 2),
          total_commission = round(coalesce(total_commission, 0) + v_commission, 2)
      where id = v_wallet.id;
    end if;
  end if;

  update transport_requests
  set status = 'confirmed', accepted_offer_id = v_offer.id, accepted_driver_id = v_offer.driver_id, accepted_price = v_offer.price
  where id = v_request.id;

  update offers set status = 'rejected' where request_id = v_request.id and status = 'pending';
  update offers set status = 'accepted' where id = v_offer.id;

  insert into audit_logs (actor_id, actor_name, action, entity_type, entity_id, details, amount)
  values (auth.uid(), v_actor_label, 'offer_accepted', 'transport_request', v_request.id,
          'Negotiated price accepted' || (case when v_commission > 0 then '; $' || v_commission || ' commission reserved from driver wallet.' else '.' end), v_commission);

  if auth.uid() = v_offer.driver_id then
    insert into notifications(user_id,type,title,message,link)
    values(v_request.customer_id,'offer_accepted','Driver accepted your counteroffer','The driver accepted your price. Your job is now confirmed.','/customer/request/'||v_request.id);
  end if;

  return jsonb_build_object('commission', v_commission);
end;
$function$;

create or replace function public.notify_driver_bid_accepted() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='confirmed' and new.accepted_driver_id is not null
     and (new.accepted_driver_id is distinct from old.accepted_driver_id or new.status is distinct from old.status) then
    if auth.uid() = new.accepted_driver_id then
      insert into public.notifications(user_id,type,title,message,link)
      values(new.accepted_driver_id,'offer_accepted','Your negotiated price was accepted','The customer confirmed your agreed price. Open the job for delivery details.','/driver/job/'||new.id);
    else
      insert into public.notifications(user_id,type,title,message,link)
      values(new.accepted_driver_id,'offer_accepted','Your offer was accepted','The customer accepted your offer. Open the job for delivery details.','/driver/job/'||new.id);
    end if;
  end if;
  return new;
end $$;

revoke all on function public.notify_driver_bid_accepted() from public, anon, authenticated;

commit;
