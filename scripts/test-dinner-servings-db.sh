#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# 本番・既存DBへ接続せず、一時クラスタで人数保存と家庭間の分離を確認する。
dinner_test_dir=$(mktemp -d "${TMPDIR:-/tmp}/kondate-dinner-servings.XXXXXX")
pg_bin=$(pg_config --bindir)
"$pg_bin/initdb" -D "$dinner_test_dir/data" -A trust --no-locale -E UTF8 > "$dinner_test_dir/init.log"
trap '"$pg_bin/pg_ctl" -D "$dinner_test_dir/data" -m fast stop > /dev/null 2>&1 || true' EXIT
"$pg_bin/pg_ctl" -D "$dinner_test_dir/data" -l "$dinner_test_dir/server.log" -o "-F -k $dinner_test_dir -c listen_addresses=''" start > /dev/null
psql_cmd=("$pg_bin/psql" -X -v ON_ERROR_STOP=1 -q -h "$dinner_test_dir" -d postgres)
"${psql_cmd[@]}" -f tests/sql/authRealtimeFixture.sql > "$dinner_test_dir/migrations.log" 2>&1
for migration in supabase/migrations/*.sql; do
  if ! "${psql_cmd[@]}" --single-transaction -f "$migration" >> "$dinner_test_dir/migrations.log" 2>&1; then
    tail -70 "$dinner_test_dir/migrations.log"
    exit 1
  fi
done
"${psql_cmd[@]}" --single-transaction -f tests/sql/dinnerServings.sql > "$dinner_test_dir/assertions.log" 2>&1 || {
  cat "$dinner_test_dir/assertions.log"
  exit 1
}
cat "$dinner_test_dir/assertions.log"
printf '今日の人数DB検証完了。ログ: %s\n' "$dinner_test_dir"
