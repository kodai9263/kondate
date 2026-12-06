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
create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
grant usage on schema public to anon, authenticated, service_role;
"""
sql(fixture)
migration = Path("supabase/migrations/20261206010838_recipe_photo_import_limits.sql")
sql("begin;\n" + migration.read_text() + "\ncommit;")
passed("最小fixtureにmigrationを単独適用")

day = "(statement_timestamp() at time zone 'Asia/Tokyo')::date"
global_table = "public.recipe_photo_import_daily_totals"
user_table = "public.recipe_photo_import_user_daily"
rpc = "public.reserve_recipe_photo_import"
users = [f"30000000-0000-4000-8000-{number:012d}" for number in range(1, 62)]
sql("insert into auth.users (id) values " + ",".join(f"('{user}')" for user in users) + ";")

def reserve(user):
    return sql(f"set role service_role; select {rpc}('{user}'::uuid);") == "t"

def reset_usage():
    # 削除対象は、このスクリプトで作った一時DBの検証用データのみ。
    sql(f"truncate {user_table}, {global_table};")

for role in ["anon", "authenticated"]:
    sql(f"set role {role}; select {rpc}('{users[0]}');", "42501")
    for table in [global_table, user_table]:
        for statement in [f"select * from {table};",
                          f"update {table} set request_count = 0;",
                          f"delete from {table};",
                          f"truncate {table};"]:
            sql(f"set role {role}; " + statement, "42501")
    sql(f"set role {role}; insert into {global_table} values ({day}, 0);", "42501")
    sql(f"set role {role}; insert into {user_table} values ('{users[0]}', {day}, 0);", "42501")
passed("anon/authenticatedによるRPC・両テーブルの読み書き・TRUNCATEを拒否")
assert_sql(f"(select bool_and(relrowsecurity) from pg_class where oid in ('{global_table}'::regclass, '{user_table}'::regclass))", "RLSが有効である")
assert_sql(f"not (select prosecdef from pg_proc where oid = '{rpc}(uuid)'::regprocedure)", "RPCはsecurity invokerである")
sql(f"set role service_role; delete from {global_table};", "42501")
sql(f"set role service_role; truncate {global_table};", "42501")
passed("RLS有効・security invoker・service_roleへの削除権限なし")

sql(f"set role service_role; select {rpc}(null);", "22023")
sql(f"set role service_role; select {rpc}('39999999-0000-4000-8000-000000000000');", "23503")
assert_sql(f"not exists(select 1 from {global_table}) and not exists(select 1 from {user_table})", "無効ユーザー要求は全体行作成もロールバックする")
passed("NULL/存在しないユーザーを拒否し、予約の副作用を残さない")

assert [reserve(users[0]) for _ in range(6)] == [True] * 5 + [False]
assert_sql(f"(select request_count from {global_table} where usage_day={day})=5", "拒否された6回目は全体数を増やさない")
assert_sql(f"(select request_count from {user_table} where user_id='{users[0]}' and usage_day={day})=5", "ユーザー数は5を超えない")
passed("1人1日5回、6回目は全体カウントも増やさず拒否")

reset_usage()
sql(f"insert into {global_table} values ({day} - 1, 50); insert into {user_table} values ('{users[0]}', {day} - 1, 5);")
assert reserve(users[0])
assert_sql(f"(select request_count from {global_table} where usage_day={day})=1", "前日の上限は当日の予約に影響しない")
passed("日本時間の前日カウントと当日カウントを分離")

reset_usage()
with ThreadPoolExecutor(max_workers=20) as executor:
    results = list(executor.map(reserve, [users[0]] * 20))
assert sum(results) == 5, f"同一ユーザー20並列の成功数: {sum(results)}"
assert_sql(f"(select request_count from {global_table} where usage_day={day})=5 and (select request_count from {user_table} where user_id='{users[0]}' and usage_day={day})=5", "同一ユーザー並列時の両カウント一致")
passed("同一ユーザー20並列でも成功5回、超過15回を拒否")

reset_usage()
with ThreadPoolExecutor(max_workers=24) as executor:
    results = list(executor.map(reserve, users[:60]))
assert sum(results) == 50, f"全体60並列の成功数: {sum(results)}"
assert_sql(f"(select request_count from {global_table} where usage_day={day})=50 and (select sum(request_count) from {user_table} where usage_day={day})=50", "全体並列時の両カウント一致")
assert reserve(users[60]) is False
passed("異なるユーザー60並列でも成功50回、超過10回と後続要求を拒否")

reserved_user = users[results.index(True)]
sql(f"delete from auth.users where id='{reserved_user}';")
assert_sql(f"not exists(select 1 from {user_table} where user_id='{reserved_user}')", "ユーザー削除で個人の利用記録が消える")
assert_sql(f"(select request_count from {global_table} where usage_day={day})=50", "ユーザー削除では全体利用枠を返却しない")
passed("auth.users削除は個人記録へCASCADEし、全体50回の記録は保持")
print("写真レシピ取り込みのDB検証が完了しました。", flush=True)
PY
