#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
sharing_test_dir=$(mktemp -d /private/tmp/kondate-sharing-db.XXXXXX)
sharing_pg_bin=$(pg_config --bindir)
trap '"$sharing_pg_bin/pg_ctl" -D "$sharing_test_dir/data" -m fast stop > /dev/null 2>&1 || true; printf "検証ログ: %s\n" "$sharing_test_dir"' EXIT
"$sharing_pg_bin/initdb" -D "$sharing_test_dir/data" -A trust --no-locale -E UTF8 > "$sharing_test_dir/init.log"
"$sharing_pg_bin/pg_ctl" -D "$sharing_test_dir/data" -l "$sharing_test_dir/server.log" -o "-F -k $sharing_test_dir -c listen_addresses=''" start > /dev/null
sharing_psql=("$sharing_pg_bin/psql" -X -w -v ON_ERROR_STOP=1 -q -h "$sharing_test_dir" -d postgres)
"${sharing_psql[@]}" -f tests/sql/authRealtimeFixture.sql > "$sharing_test_dir/migrations.log" 2>&1
for migration in supabase/migrations/*.sql; do
  if ! "${sharing_psql[@]}" --single-transaction -f "$migration" >> "$sharing_test_dir/migrations.log" 2>&1; then tail -60 "$sharing_test_dir/migrations.log"; exit 1; fi
done
for regression in householdRecipeSharing importedRecipePublicationRights recipePublications recipePhotoOrigin recipeContentReview; do
  if ! "${sharing_psql[@]}" -f "tests/sql/$regression.sql" > "$sharing_test_dir/$regression.log" 2>&1; then cat "$sharing_test_dir/$regression.log"; exit 1; fi
  tail -5 "$sharing_test_dir/$regression.log"
done

# 別接続から同じ保存を同時送信しても、公開版を1件だけ作る。
"${sharing_psql[@]}" -c "insert into auth.users(id,email) values('10000000-0000-4000-8000-000000000074','sharing-race@example.test');" > "$sharing_test_dir/race-setup.log"
sharing_race_sql="set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000074',false);
select public.save_household_recipe_with_rights(
'20000000-0000-4000-8000-000000000074','30000000-0000-4000-8000-000000000074',null,
'{\"name\":\"同時保存の料理\",\"side\":\"\",\"servings\":4,\"cookMinutes\":20,\"proteinSource\":\"egg\",\"ingredients\":\"卵 2個\",\"morning\":\"\",\"steps\":\"加熱する\",\"importMethod\":\"photo\"}',
'community',0,true);"
sharing_race_pids=()
for attempt in 1 2; do
  "${sharing_psql[@]}" -c "$sharing_race_sql" > "$sharing_test_dir/race-$attempt.log" 2>&1 &
  sharing_race_pids+=("$!")
done
for sharing_race_pid in "${sharing_race_pids[@]}"; do
  if ! wait "$sharing_race_pid"; then cat "$sharing_test_dir"/race-*.log; exit 1; fi
done
"${sharing_psql[@]}" -c "do \$\$ begin
  if (select count(*) from public.recipe_publication_versions where source_recipe_id='20000000-0000-4000-8000-000000000074')<>1 then raise exception 'concurrent duplicate'; end if;
  if (select version from public.recipe_publications where source_recipe_id='20000000-0000-4000-8000-000000000074')<>1 then raise exception 'concurrent version mismatch'; end if;
  if (select count(*) from kondate_private.recipe_publication_rights where source_recipe_id='20000000-0000-4000-8000-000000000074')<>1 then raise exception 'concurrent audit mismatch'; end if;
end \$\$;"
printf 'PASS: 別接続の同時再送でも公開版は1件・両方の保存が成功\n'
