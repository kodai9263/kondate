-- 本番ではservice_roleにも家族・プロフィールのテーブル権限がないため、
-- 契約判定に使うID列だけを読み取り可能にする。名前などへの権限は追加しない。
grant select (id, household_id) on public.profiles to service_role;
grant select (id) on public.households to service_role;

-- 画像や抽出本文は保存せず、成功・失敗と枠の予約だけを記録する。
create table public.recipe_photo_import_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  household_id uuid references public.households(id) on delete set null,
  tier text not null check (tier in ('free', 'family')),
  usage_month date not null,
  state text not null default 'reserved' check (state in ('reserved', 'succeeded', 'failed')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp() + interval '2 minutes'
);
create index recipe_photo_import_free_usage on public.recipe_photo_import_requests(user_id, state, expires_at) where tier = 'free';
create index recipe_photo_import_family_usage on public.recipe_photo_import_requests(household_id, usage_month, state, expires_at) where tier = 'family';
alter table public.recipe_photo_import_requests enable row level security;
revoke all on public.recipe_photo_import_requests from public, anon, authenticated, service_role;
grant select, insert, update on public.recipe_photo_import_requests to service_role;

-- 旧APIは新しい枠を迂回できないよう閉じる。新APIの反映まで一時的に読み取り不可となる。
create or replace function public.reserve_recipe_photo_import(target_user_id uuid)
returns boolean language sql security invoker set search_path = '' as $$ select false $$;
comment on function public.reserve_recipe_photo_import(uuid) is '廃止済み。旧APIによるプラン回数制限の迂回を防ぐため常に拒否する。';

create function public.reserve_recipe_photo_import_quota(target_user_id uuid)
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

  -- 家族の作成者権限や無料体験を、有料契約と取り違えない。
  if exists(select 1 from public.household_billing_access
    where household_id = family_id and plan_id in ('family_monthly', 'family_yearly')
      and status = 'active' and current_period_end > at_time) then
    quota_tier := 'family'; quota_limit := 30;
  end if;
  select count(*) into used_count from public.recipe_photo_import_requests
    where tier = quota_tier
      and ((quota_tier = 'free' and user_id = target_user_id)
        or (quota_tier = 'family' and household_id = family_id and usage_month = month_jst))
      and (state = 'succeeded' or (state = 'reserved' and expires_at > at_time));
  if used_count >= quota_limit then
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

create function public.finish_recipe_photo_import_quota(target_user_id uuid, reservation_id uuid, succeeded boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  reservation public.recipe_photo_import_requests%rowtype;
begin
  perform pg_advisory_xact_lock(73142, 30);
  select * into reservation from public.recipe_photo_import_requests where id = reservation_id and user_id = target_user_id for update;
  if not found or succeeded is null then return false; end if;
  if not succeeded then
    -- 確定応答を失った場合も、APIが失敗を返す前に補償できる。
    update public.recipe_photo_import_requests set state = 'failed' where id = reservation.id;
    return true;
  end if;
  if reservation.state = 'succeeded' then return true; end if;
  if reservation.state <> 'reserved' or reservation.expires_at <= clock_timestamp() then return false; end if;
  update public.recipe_photo_import_requests set state = 'succeeded' where id = reservation.id;
  return true;
end;
$$;
revoke all on function public.reserve_recipe_photo_import_quota(uuid), public.finish_recipe_photo_import_quota(uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.reserve_recipe_photo_import_quota(uuid), public.finish_recipe_photo_import_quota(uuid, uuid, boolean) to service_role;
comment on table public.recipe_photo_import_requests is '無料は利用者ごと累計3回、有効な家族契約は家族ごと日本時間の暦月30回。成功と有効な予約のみ消費。期限切れ予約は自動的に集計対象外。';
