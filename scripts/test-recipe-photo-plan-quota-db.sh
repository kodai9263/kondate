#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# 既存DBや外部ネットワークを使わず、一時クラスタに今回の変更だけを適用する。
photo_test_dir=$(mktemp -d /private/tmp/kondate-photo-import-db.XXXXXX)
photo_pg_bin=$(pg_config --bindir)
trap '"$photo_pg_bin/pg_ctl" -D "$photo_test_dir/data" -m fast stop > "$photo_test_dir/stop.log" 2>&1 || true; printf "検証ログ: %s\n" "$photo_test_dir"' EXIT
"$photo_pg_bin/initdb" -D "$photo_test_dir/data" -A trust --no-locale --no-clean -E UTF8 > "$photo_test_dir/init.log"
"$photo_pg_bin/pg_ctl" -D "$photo_test_dir/data" -l "$photo_test_dir/server.log" -o "-F -k $photo_test_dir -c listen_addresses=''" start > "$photo_test_dir/start.log"

PHOTO_IMPORT_TEST_DIR="$photo_test_dir" PHOTO_IMPORT_PG_BIN="$photo_pg_bin" python3 - <<'PY'
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import pwd
import subprocess

test_dir = Path(os.environ["PHOTO_IMPORT_TEST_DIR"])
pg_bin = Path(os.environ["PHOTO_IMPORT_PG_BIN"])
# 呼び出し元の接続設定・サービス設定を引き継がず、接続先を一時ソケットに固定する。
command_env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
command = [str(pg_bin / "psql"), "-X", "-w", "-v", "ON_ERROR_STOP=1", "-Atq",
           "-h", str(test_dir), "-p", "5432", "-d", "postgres", "-U", pwd.getpwuid(os.getuid()).pw_name]

def sql(statement, expected_error=None):
    result = subprocess.run(command, input="\\set VERBOSITY verbose\n" + statement,
                            text=True, capture_output=True, env=command_env, timeout=30)
    if expected_error:
        assert result.returncode != 0 and expected_error in result.stderr, result.stderr or result.stdout
    else:
        assert result.returncode == 0, result.stderr
    return result.stdout.strip()

def assert_sql(expression, message):
    assert sql("select (" + expression + ");") == "t", message

def passed(message):
    print("PASS " + message, flush=True)
    with (test_dir / "assertions.log").open("a") as log:
        log.write("PASS " + message + "\n")

fixture = """
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema kondate_private;
grant usage on schema kondate_private to service_role;
-- 利用権限の実装はtest-individual-plans-db.shで実際のスキーマと合わせて検証する。
create function kondate_private.access_for_user(uuid) returns jsonb language sql as $$ select '{"canAccess":true}'::jsonb $$;
revoke all on function kondate_private.access_for_user(uuid) from public;
grant execute on function kondate_private.access_for_user(uuid) to service_role;
create table auth.users (id uuid primary key);
create table public.households (id uuid primary key);
create table public.profiles (id uuid primary key references auth.users(id), household_id uuid references public.households(id));
create table public.household_subscriptions (household_id uuid primary key, plan_id text, status text, current_period_end timestamptz,
  stripe_customer_id text, stripe_subscription_id text, cancel_at_period_end boolean, monitor_started_at timestamptz);
create table public.household_apple_subscriptions (household_id uuid primary key, plan_id text, status text, current_period_end timestamptz);
grant usage on schema public to anon, authenticated, service_role;
grant select on public.household_subscriptions, public.household_apple_subscriptions to service_role;
"""
sql(fixture)
# 本番と同じStripe/Apple統合ビュー定義を使用する。
view_source = Path("supabase/migrations/20261031063743_apple_family_subscriptions.sql").read_text()
sql(view_source[view_source.index("create view public.household_billing_access"):view_source.index("create or replace function public.household_has_active_subscription")])
sql(Path("supabase/migrations/20261206022532_recipe_photo_import_limits.sql").read_text())
sql(Path("supabase/migrations/20261208214408_recipe_photo_plan_quota.sql").read_text())
sql(Path("supabase/migrations/20261227042750_recipe_photo_unlimited_users.sql").read_text())
# ここでは回数処理と並列性を検証する。本人・家族の権限は全migrationのDB検証で確認する。
sql("""create or replace function kondate_private.access_for_user(target_user_id uuid) returns jsonb language sql as $$
  select jsonb_build_object('canAccess',true,'canImportPhotos',exists(
    select 1 from public.profiles p join public.household_billing_access b on b.household_id=p.household_id
    where p.id=target_user_id and b.plan_id in ('individual_monthly','individual_yearly','family_monthly','family_yearly')
    and b.status='active' and b.current_period_end>now())) $$;""")
latest=Path("supabase/migrations/20261228000000_paid_photo_import_trial_upgrade.sql").read_text()
sql(latest[latest.index("create or replace function public.reserve_recipe_photo_import_quota"):])
passed("既存migrationと実際の契約ビューに新migrationを適用")

import json
users = [f"30000000-0000-4000-8000-{n:012d}" for n in range(1, 63)]
households = [f"20000000-0000-4000-8000-{n:012d}" for n in range(1, 63)]
for u, h in zip(users, households):
    sql(f"insert into auth.users values ('{u}'); insert into public.households values ('{h}'); insert into public.profiles values ('{u}','{h}');")
ledger = "public.recipe_photo_import_requests"
global_table = "public.recipe_photo_import_daily_totals"
rpc = "public.reserve_recipe_photo_import_quota"
finish_rpc = "public.finish_recipe_photo_import_quota"
day = "(clock_timestamp() at time zone 'Asia/Tokyo')::date"
month = "date_trunc('month', clock_timestamp() at time zone 'Asia/Tokyo')::date"

def reset():
    # この実行で作った一時クラスタ内の検証データだけを初期化する。
    sql(f"truncate {ledger}, {global_table}, public.household_subscriptions, public.household_apple_subscriptions;")

def reserve(user):
    return json.loads(sql(f"set role service_role; select {rpc}('{user}');"))

def finish(user, record, success=True):
    return sql(f"set role service_role; select {finish_rpc}('{user}','{record['reservationId']}',{'true' if success else 'false'});") == "t"

def paid(household, status='active', end="clock_timestamp()+interval '1 day'", apple=False):
    table = "household_apple_subscriptions" if apple else "household_subscriptions"
    sql(f"insert into public.{table}(household_id,plan_id,status,current_period_end) values ('{household}','family_monthly','{status}',{end}) on conflict(household_id) do update set status=excluded.status,current_period_end=excluded.current_period_end;")

for role in ['anon', 'authenticated']:
    sql(f"set role {role}; select {rpc}('{users[0]}');", '42501')
    sql(f"set role {role}; select {finish_rpc}('{users[0]}','40000000-0000-4000-8000-000000000001',true);", '42501')
    for stmt in [f"select * from {ledger}", f"update {ledger} set state='failed'", f"delete from {ledger}", f"truncate {ledger}"]:
        sql(f"set role {role}; {stmt};", '42501')
assert_sql(f"(select relrowsecurity from pg_class where oid='{ledger}'::regclass)", 'RLS')
assert_sql(f"not (select prosecdef from pg_proc where oid='{rpc}(uuid)'::regprocedure)", 'invoker')
assert sql(f"set role service_role; select public.reserve_recipe_photo_import('{users[0]}');") == 'f'
assert reserve('39999999-0000-4000-8000-000000000000')['error'] == 'family_access_required'
passed("権限・RLS・未知ユーザー拒否・旧API迂回防止")

with ThreadPoolExecutor(max_workers=20) as pool: results=list(pool.map(reserve,[users[0]]*20))
assert all(v.get('error')=='photo_import_paid_required' for v in results)
assert_sql(f"(select count(*) from {ledger})=0", '未課金は予約しない')
assert_sql(f"(select count(*) from {global_table})=0", '未課金は全体回数も使わない')
passed("無料の20並列要求をすべて拒否し、利用回数を消費しない")

reset(); paid(households[0])
item=reserve(users[0]); assert not finish(users[1],item)
assert finish(users[0],item,False); assert finish(users[0],item,False); assert not finish(users[0],item,True)
assert reserve(users[0])['remaining']==29
assert_sql(f"(select request_count from {global_table} where usage_day={day})=2", '失敗も全体送信上限には残す')
passed("失敗返却・二重返却・他人の予約操作拒否・全体コスト上限保持")

reset(); paid(households[0])
for n in range(30): item=reserve(users[0])
assert 'error' in reserve(users[0])
sql(f"update {ledger} set expires_at=clock_timestamp()-interval '1 second';")
assert not finish(users[0],item)
assert reserve(users[0])['remaining']==29
passed("プロセス中断で残った予約の期限切れ返却と遅延成功の拒否")

reset(); paid(households[0]); sql(f"update public.profiles set household_id='{households[0]}' where id='{users[1]}';")
with ThreadPoolExecutor(max_workers=20) as pool: results=list(pool.map(reserve,[users[0],users[1]]*20))
assert len([v for v in results if 'reservationId' in v])==30
assert reserve(users[0])['error']=='photo_import_monthly_limit'
for i,item in enumerate(results):
    if 'reservationId' in item: assert finish(users[i % 2],item)
assert reserve(users[1])['error']=='photo_import_monthly_limit'

sql(f"update {ledger} set state='succeeded', usage_month=({month}-interval '1 month')::date;")
assert reserve(users[1])['remaining']==29
passed("有料家族2人40並列で共有30回・日本時間の月替わりリセット")

reset()
for status,end in [('trialing',"clock_timestamp()+interval '1 day'"),('active',"clock_timestamp()-interval '1 second'"),('expired',"clock_timestamp()+interval '1 day'"),('active','null')]:
    paid(households[0],status,end); assert reserve(users[0])['error']=='photo_import_paid_required'
paid(households[0]); item=reserve(users[0]); assert item['tier']=='family'; finish(users[0],item)
paid(households[0], 'expired'); assert reserve(users[0])['error']=='photo_import_paid_required'
paid(households[0]); assert reserve(users[0])['remaining']==28
passed("無料体験・期限切れ・期限不明は拒否、解約再加入で月枠を増やさない")

reset(); paid(households[0], apple=True)
assert reserve(users[0])['tier']=='family'
sql("update public.household_apple_subscriptions set current_period_end=clock_timestamp()-interval '1 second';")
assert reserve(users[0])['error']=='photo_import_paid_required'
passed("Appleの有効契約と期限切れも同一ルールで判定")

reset()
for household in households: paid(household)
with ThreadPoolExecutor(max_workers=20) as pool: results=list(pool.map(reserve,users))
assert len([v for v in results if 'reservationId' in v])==50
assert len([v for v in results if v.get('error')=='photo_import_service_limit'])==12
passed("全体62並列でも送信50回まで、失敗返却で全体枠は増えない")

reset(); paid(households[0])
sql(f"insert into kondate_private.recipe_photo_unlimited_users(user_id) values ('{users[0]}');")
with ThreadPoolExecutor(max_workers=20) as pool: results=list(pool.map(reserve,[users[0]]*62))
assert len([v for v in results if v.get('tier')=='unlimited'])==50
assert len([v for v in results if v.get('error')=='photo_import_service_limit'])==12
passed("無制限対象の62並列要求も全体50回で停止、月30回は適用しない")

assert_sql("date_trunc('month', timestamptz '2027-01-31 14:59:59+00' at time zone 'Asia/Tokyo')::date = date '2027-01-01'", '月末')
assert_sql("date_trunc('month', timestamptz '2027-01-31 15:00:00+00' at time zone 'Asia/Tokyo')::date = date '2027-02-01'", '月初')
passed("日本時間の月初境界")
print("写真取り込みプラン別回数のDB検証完了",flush=True)

PY
