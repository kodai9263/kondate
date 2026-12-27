-- 対象者の登録は本番反映の承認後に別途行う。利用者自身は登録・変更できない。
create table kondate_private.recipe_photo_unlimited_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
alter table kondate_private.recipe_photo_unlimited_users enable row level security;
revoke all on kondate_private.recipe_photo_unlimited_users from public, anon, authenticated, service_role;
grant select on kondate_private.recipe_photo_unlimited_users to service_role;
comment on table kondate_private.recipe_photo_unlimited_users is '写真読み取りの個人回数制限のみ免除する管理者設定。全体日次上限・利用権限・提供期限は維持する。';

alter table public.recipe_photo_import_requests
  drop constraint recipe_photo_import_requests_tier_check,
  add constraint recipe_photo_import_requests_tier_check check (tier in ('free', 'family', 'unlimited'));

create or replace function public.reserve_recipe_photo_import_quota(target_user_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  at_time timestamptz;
  usage_day_jst date;
  month_jst date;
  family_id uuid;
  quota_tier text := 'free';
  quota_limit integer := 3;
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

  -- 無料体験は3回のまま。個人・家族の実課金のみ共通の月30回枠を使う。
  if exists(select 1 from public.household_billing_access
    where household_id = family_id and plan_id in ('individual_monthly','individual_yearly','family_monthly','family_yearly')
      and status = 'active' and current_period_end > at_time) then
    quota_tier := 'family'; quota_limit := 30;
  end if;
  -- 例外は本人だけに適用し、世帯の共有30回枠とは分けて記録する。
  if exists(select 1 from kondate_private.recipe_photo_unlimited_users where user_id = target_user_id) then
    quota_tier := 'unlimited'; quota_limit := null;
  end if;
  select count(*) into used_count from public.recipe_photo_import_requests
    where tier = quota_tier
      and ((quota_tier = 'free' and user_id = target_user_id)
        or (quota_tier = 'family' and household_id = family_id and usage_month = month_jst))
      and (state = 'succeeded' or (state = 'reserved' and expires_at > at_time));
  if quota_limit is not null and used_count >= quota_limit then
    return jsonb_build_object('error', case when quota_tier = 'free' then 'photo_import_free_limit' else 'photo_import_monthly_limit' end);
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
