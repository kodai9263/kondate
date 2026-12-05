#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
publication_test_dir=$(mktemp -d /tmp/kondate-publications-db.XXXXXX)
printf "検証ログ: %s\n" "$publication_test_dir"
pg_bin=$(pg_config --bindir)
"$pg_bin/initdb" -D "$publication_test_dir/data" -A trust --no-locale -E UTF8 > "$publication_test_dir/init.log"
trap '"$pg_bin/pg_ctl" -D "$publication_test_dir/data" -m fast stop > /dev/null 2>&1 || true' EXIT
"$pg_bin/pg_ctl" -D "$publication_test_dir/data" -l "$publication_test_dir/server.log" -o "-F -k $publication_test_dir -c listen_addresses=''" start > /dev/null
psql_cmd=("$pg_bin/psql" -X -v ON_ERROR_STOP=1 -q -h "$publication_test_dir" -d postgres)
"${psql_cmd[@]}" -f tests/sql/authRealtimeFixture.sql > "$publication_test_dir/migrations.log" 2>&1
for migration in supabase/migrations/*.sql; do
  "${psql_cmd[@]}" --single-transaction -f "$migration" >> "$publication_test_dir/migrations.log" 2>&1
done
"${psql_cmd[@]}" -f tests/sql/recipePublications.sql
