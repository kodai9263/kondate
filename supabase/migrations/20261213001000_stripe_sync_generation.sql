-- Stripe取得中はDBロックを保持せず、最新の取得開始だけが契約を反映できる。
create table kondate_private.stripe_sync_generations (
  household_id uuid primary key references public.households(id) on delete cascade,
  sync_token uuid not null,
  applied boolean not null default false
);
revoke all on kondate_private.stripe_sync_generations from public,anon,authenticated,service_role;

create function public.claim_household_stripe_sync(target_household_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare claimed uuid;
begin
  if target_household_id is null then return null; end if;
  -- Apple通知・退会と同じ世帯ロックを、短いDB操作の間だけ共有する。
  perform pg_advisory_xact_lock(hashtextextended(target_household_id::text,0));
  if not exists(select 1 from public.households where id=target_household_id)
    or exists(select 1 from public.account_deletion_requests where household_id=target_household_id and last_member) then return null; end if;
  insert into kondate_private.stripe_sync_generations(household_id,sync_token)
    values(target_household_id,gen_random_uuid())
    on conflict(household_id) do update set sync_token=excluded.sync_token,applied=false
    returning sync_token into claimed;
  return claimed;
end;
$$;
revoke all on function public.claim_household_stripe_sync(uuid) from public,anon,authenticated;
grant execute on function public.claim_household_stripe_sync(uuid) to service_role;

create function public.apply_household_stripe_sync(sync_token_input uuid,subscription_input jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  target_household uuid := (subscription_input->>'household_id')::uuid;
  current_sync kondate_private.stripe_sync_generations%rowtype;
  current_subscription public.household_subscriptions%rowtype;
  incoming_active boolean;
begin
  if target_household is null or sync_token_input is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_household::text,0));
  select * into current_sync from kondate_private.stripe_sync_generations where household_id=target_household for update;
  if not found then return false; end if;
  -- 正しい通知を並行処理で捨てない。世代競合はStripeへ再送を要求する。
  if current_sync.sync_token<>sync_token_input then raise exception 'stripe_sync_superseded'; end if;
  if current_sync.applied then return false; end if;
  if not exists(select 1 from public.households where id=target_household)
    or exists(select 1 from public.account_deletion_requests where household_id=target_household and last_member) then return false; end if;
  if coalesce(subscription_input->>'plan_id','') not in ('individual_monthly','individual_yearly','family_monthly','family_yearly')
    or nullif(subscription_input->>'stripe_customer_id','') is null
    or nullif(subscription_input->>'stripe_subscription_id','') is null then raise exception 'invalid_stripe_subscription'; end if;
  select * into current_subscription from public.household_subscriptions where household_id=target_household for update;
  incoming_active := coalesce(subscription_input->>'status' in ('active','trialing')
    and ((subscription_input->>'current_period_end') is null or (subscription_input->>'current_period_end')::timestamptz>now()),false);
  -- 別契約の終了通知で、現在の契約や失効後の個人購入者を置き換えない。
  if current_subscription.stripe_subscription_id is not null
    and current_subscription.stripe_subscription_id is distinct from subscription_input->>'stripe_subscription_id'
    and not incoming_active then return false; end if;
  insert into public.household_subscriptions(household_id,plan_id,status,stripe_customer_id,stripe_subscription_id,
    current_period_end,cancel_at_period_end,billing_user_id,updated_at)
  values(target_household,subscription_input->>'plan_id',subscription_input->>'status',subscription_input->>'stripe_customer_id',
    subscription_input->>'stripe_subscription_id',(subscription_input->>'current_period_end')::timestamptz,
    coalesce((subscription_input->>'cancel_at_period_end')::boolean,false),(subscription_input->>'billing_user_id')::uuid,now())
  on conflict(household_id) do update set plan_id=excluded.plan_id,status=excluded.status,
    stripe_customer_id=excluded.stripe_customer_id,stripe_subscription_id=excluded.stripe_subscription_id,
    current_period_end=excluded.current_period_end,cancel_at_period_end=excluded.cancel_at_period_end,
    billing_user_id=case when subscription_input ? 'billing_user_id' then excluded.billing_user_id else household_subscriptions.billing_user_id end,
    updated_at=excluded.updated_at;
  update kondate_private.stripe_sync_generations set applied=true where household_id=target_household;
  return true;
end;
$$;
revoke all on function public.apply_household_stripe_sync(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.apply_household_stripe_sync(uuid,jsonb) to service_role;
