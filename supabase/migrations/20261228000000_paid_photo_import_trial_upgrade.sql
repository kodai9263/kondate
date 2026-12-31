-- 写真取り込みを有料契約限定にし、無料体験中の本人による購入を許可する。
-- 既存の予約・成功履歴は保持し、プラン変更で月間回数を増やさない。
create or replace function kondate_private.household_can_share(h uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select case when b.plan_id in ('individual_monthly','individual_yearly','family_monthly','family_yearly')
    and b.status in ('active','trialing') and (b.current_period_end is null or b.current_period_end>now())
    then b.plan_id in ('family_monthly','family_yearly')
    else exists(select 1 from public.household_free_trials t where t.household_id=h and t.sharing_enabled
      and t.started_at<=now() and t.expires_at>now()) end
  from public.household_billing_access b where b.household_id=h;
$$;
revoke all on function kondate_private.household_can_share(uuid) from public,anon,authenticated;

-- 任意ユーザーを受け取る内部関数はクライアントへ公開しない。
create or replace function kondate_private.access_for_user(target_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  h uuid; b record; t record; anonymous boolean; paid boolean := false;
  trial_active boolean := false; sharing boolean := false; accessible boolean := false; base_user uuid;
begin
  select p.household_id,u.is_anonymous into h,anonymous from public.profiles p
    join auth.users u on u.id=p.id where p.id=target_user_id;
  if h is null then return jsonb_build_object('planId','free','hasPaidPlan',false,'canPlan',false,
    'canShare',false,'canAccess',false,'canPurchase',false,'canImportPhotos',false,'trialActive',false,'trialExpiresAt',null,'billingUserId',null); end if;
  select * into b from public.household_billing_access where household_id=h;
  select * into t from public.household_free_trials where household_id=h;
  paid := coalesce(b.plan_id in ('individual_monthly','individual_yearly','family_monthly','family_yearly')
    and b.status in ('active','trialing') and (b.current_period_end is null or b.current_period_end>now()),false);
  trial_active := coalesce(t.started_at<=now() and t.expires_at>now() and (not anonymous or t.sharing_enabled),false);
  sharing := coalesce((paid and b.plan_id in ('family_monthly','family_yearly')) or (not paid and trial_active and t.sharing_enabled),false);
  -- 個人購入者、新30日体験の作成者を固定。旧家庭だけ従来の代表判定を残す。
  if b.plan_id in ('individual_monthly','individual_yearly') then base_user := b.billing_user_id;
  elsif t.primary_user_id is not null then base_user := t.primary_user_id;
  else select id into base_user from public.profiles where household_id=h order by created_at,id limit 1; end if;
  accessible := sharing or coalesce(base_user=target_user_id,false);
  return jsonb_build_object('planId',coalesce(b.plan_id,'free'),'hasPaidPlan',paid,
    'canPlan',accessible and (paid or trial_active),'canShare',accessible and sharing,'canAccess',accessible,
    -- 体験中でも本人の明示的な購入を許可し、招待メンバーの新規契約は許可しない。
    'canPurchase',accessible and coalesce(base_user=target_user_id,false) and not anonymous and not paid,
    'canImportPhotos',accessible and not anonymous and coalesce(paid and b.status='active' and b.current_period_end>now(),false),
    'trialActive',trial_active,'trialExpiresAt',t.expires_at,'billingUserId',b.billing_user_id);
end;
$$;
revoke all on function kondate_private.access_for_user(uuid) from public,anon,authenticated;
grant usage on schema kondate_private to service_role;
grant execute on function kondate_private.access_for_user(uuid) to service_role;

create or replace function public.reserve_recipe_photo_import_quota(target_user_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  at_time timestamptz;
  usage_day_jst date;
  month_jst date;
  family_id uuid;
  quota_tier text := 'family';
  quota_limit integer := 30;
  used_count integer;
  global_count integer;
  reservation_id uuid;
begin
  -- 日付をまたぐ同時実行・予約の確定も同じ順序で直列化する。
  perform pg_advisory_xact_lock(73142, 30);
  at_time := clock_timestamp();
  usage_day_jst := (at_time at time zone 'Asia/Tokyo')::date;
  month_jst := date_trunc('month', at_time at time zone 'Asia/Tokyo')::date;
  select household_id into family_id from public.profiles where id = target_user_id;
  if family_id is null then return jsonb_build_object('error', 'family_access_required'); end if;

  if not coalesce((kondate_private.access_for_user(target_user_id)->>'canAccess')::boolean,false) then
    return jsonb_build_object('error','family_access_required');
  end if;

  -- 回数免除の対象者にも有料契約を必須とし、無料枠の予約は新規作成しない。
  if not coalesce((kondate_private.access_for_user(target_user_id)->>'canImportPhotos')::boolean,false) then
    return jsonb_build_object('error','photo_import_paid_required');
  end if;
  -- 例外は本人だけに適用し、世帯の共有30回枠とは分けて記録する。
  if exists(select 1 from kondate_private.recipe_photo_unlimited_users where user_id = target_user_id) then
    quota_tier := 'unlimited'; quota_limit := null;
  end if;
  select count(*) into used_count from public.recipe_photo_import_requests
    where tier = quota_tier
      and (quota_tier = 'family' and household_id = family_id and usage_month = month_jst)
      and (state = 'succeeded' or (state = 'reserved' and expires_at > at_time));
  if quota_limit is not null and used_count >= quota_limit then
    return jsonb_build_object('error', 'photo_import_monthly_limit');
  end if;

  -- 利用者の成功回数とは別に、失敗も含む外部API送信の全体上限を維持する。
  insert into public.recipe_photo_import_daily_totals(usage_day) values (usage_day_jst) on conflict do nothing;
  select request_count into global_count from public.recipe_photo_import_daily_totals where usage_day = usage_day_jst for update;
  if global_count >= 50 then return jsonb_build_object('error', 'photo_import_service_limit'); end if;
  insert into public.recipe_photo_import_requests(user_id, household_id, tier, usage_month, created_at, expires_at)
    values(target_user_id, family_id, quota_tier, month_jst, at_time, at_time + interval '2 minutes') returning id into reservation_id;
  update public.recipe_photo_import_daily_totals set request_count = request_count + 1 where usage_day = usage_day_jst;
  return jsonb_build_object('reservationId', reservation_id, 'tier', quota_tier, 'limit', quota_limit,
    'remaining', quota_limit - used_count - 1);
end;
$$;

revoke all on function public.reserve_recipe_photo_import_quota(uuid) from public, anon, authenticated;
grant execute on function public.reserve_recipe_photo_import_quota(uuid) to service_role;

comment on table public.recipe_photo_import_requests is '写真取り込みは有効な有料契約のみ。通常は世帯ごと日本時間の暦月30回。過去の無料枠履歴は保持する。';
