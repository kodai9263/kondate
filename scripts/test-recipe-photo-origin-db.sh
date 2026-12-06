#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# 本番・既存DBへ接続せず、一時クラスタで全migrationと公開制限の回帰を検証する。
photo_origin_dir=$(mktemp -d /private/tmp/kondate-photo-origin-db.XXXXXX)
photo_origin_pg_bin=$(pg_config --bindir)
trap '"$photo_origin_pg_bin/pg_ctl" -D "$photo_origin_dir/data" -m fast stop > "$photo_origin_dir/stop.log" 2>&1 || true; printf "検証ログ: %s\n" "$photo_origin_dir"' EXIT
"$photo_origin_pg_bin/initdb" -D "$photo_origin_dir/data" -A trust --no-locale --no-clean -E UTF8 > "$photo_origin_dir/init.log"
"$photo_origin_pg_bin/pg_ctl" -D "$photo_origin_dir/data" -l "$photo_origin_dir/server.log" -o "-F -k $photo_origin_dir -c listen_addresses=''" start > "$photo_origin_dir/start.log"
photo_origin_psql=("$photo_origin_pg_bin/psql" -X -w -v ON_ERROR_STOP=1 -q -h "$photo_origin_dir" -p 5432 -U "$(id -un)" -d postgres)
"${photo_origin_psql[@]}" -f tests/sql/authRealtimeFixture.sql > "$photo_origin_dir/migrations.log" 2>&1
for migration in supabase/migrations/*.sql; do
  if ! "${photo_origin_psql[@]}" --single-transaction -f "$migration" >> "$photo_origin_dir/migrations.log" 2>&1; then
    tail -60 "$photo_origin_dir/migrations.log"
    exit 1
  fi
done
for regression in recipeContentReview householdRecipeUrlImport recipePublications recipePhotoOrigin; do
  if ! "${photo_origin_psql[@]}" -f "tests/sql/$regression.sql" > "$photo_origin_dir/$regression.log" 2>&1; then
    cat "$photo_origin_dir/$regression.log"
    exit 1
  fi
  tail -5 "$photo_origin_dir/$regression.log"
done
