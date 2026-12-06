-- 外部AIを呼ぶ前の予約だけを記録し、画像・抽出結果は保存しない。
create table public.recipe_photo_import_daily_totals (
  usage_day date primary key,
  request_count integer not null default 0 check (request_count between 0 and 50)
);

create table public.recipe_photo_import_user_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_day date not null,
  request_count integer not null default 0 check (request_count between 0 and 5),
  primary key (user_id, usage_day)
);

alter table public.recipe_photo_import_daily_totals enable row level security;
alter table public.recipe_photo_import_user_daily enable row level security;
revoke all on table public.recipe_photo_import_daily_totals, public.recipe_photo_import_user_daily from public, anon, authenticated, service_role;
grant select, insert, update on table public.recipe_photo_import_daily_totals, public.recipe_photo_import_user_daily to service_role;

create function public.reserve_recipe_photo_import(target_user_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  today_jst date := (statement_timestamp() at time zone 'Asia/Tokyo')::date;
  global_count integer;
  user_count integer;
begin
  if target_user_id is null then
    raise exception 'unauthenticated' using errcode = '22023';
  end if;

  insert into public.recipe_photo_import_daily_totals (usage_day)
  values (today_jst) on conflict (usage_day) do nothing;

  -- 全体→ユーザーの順にロックし、複数サーバーからの同時要求も直列化する。
  select request_count into global_count
  from public.recipe_photo_import_daily_totals
  where usage_day = today_jst for update;
  if global_count >= 50 then return false; end if;

  insert into public.recipe_photo_import_user_daily (user_id, usage_day)
  values (target_user_id, today_jst) on conflict (user_id, usage_day) do nothing;
  select request_count into user_count
  from public.recipe_photo_import_user_daily
  where user_id = target_user_id and usage_day = today_jst for update;
  if user_count >= 5 then return false; end if;

  update public.recipe_photo_import_daily_totals
  set request_count = request_count + 1 where usage_day = today_jst;
  update public.recipe_photo_import_user_daily
  set request_count = request_count + 1
  where user_id = target_user_id and usage_day = today_jst;
  return true;
end;
$$;

revoke all on function public.reserve_recipe_photo_import(uuid) from public, anon, authenticated, service_role;
grant execute on function public.reserve_recipe_photo_import(uuid) to service_role;

comment on function public.reserve_recipe_photo_import(uuid) is '写真読み取り前の回数予約。1人1日5回、全体1日50回（日本時間）。失敗分も返却しない。';
