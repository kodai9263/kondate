#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# 本番へ接続せず、一時クラスタと専用Unixソケットだけで検証する。
unset PGSERVICE PGSERVICEFILE PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGOPTIONS
stripe_test_dir=$(mktemp -d /private/tmp/kondate-stripe-sync.XXXXXX)
stripe_pg_bin=$(pg_config --bindir)
"$stripe_pg_bin/initdb" -D "$stripe_test_dir/data" -A trust --no-locale -E UTF8 > "$stripe_test_dir/init.log"
trap '"$stripe_pg_bin/pg_ctl" -D "$stripe_test_dir/data" -m fast stop > "$stripe_test_dir/stop.log" 2>&1 || true; printf "検証ログ: %s\n" "$stripe_test_dir"' EXIT
"$stripe_pg_bin/pg_ctl" -D "$stripe_test_dir/data" -l "$stripe_test_dir/server.log" -o "-F -k $stripe_test_dir -c listen_addresses=''" start > "$stripe_test_dir/start.log"
stripe_psql=("$stripe_pg_bin/psql" -X -w -v ON_ERROR_STOP=1 -q -h "$stripe_test_dir" -p 5432 -U "$(id -un)" -d postgres)
"${stripe_psql[@]}" -f tests/sql/authRealtimeFixture.sql > "$stripe_test_dir/migrations.log" 2>&1
for migration in supabase/migrations/*.sql; do
  if ! "${stripe_psql[@]}" --single-transaction -f "$migration" >> "$stripe_test_dir/migrations.log" 2>&1; then
    tail -70 "$stripe_test_dir/migrations.log"
    exit 1
  fi
done
if ! "${stripe_psql[@]}" --single-transaction -f tests/sql/stripeSyncGeneration.sql > "$stripe_test_dir/assertions.log" 2>&1; then
  tail -90 "$stripe_test_dir/assertions.log"
  exit 1
fi
rg 'PASS:' "$stripe_test_dir/assertions.log"
printf 'Stripe通知の世代制御DB検証完了\n'
