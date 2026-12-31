#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# 既存DB・外部接続を使用せず、専用Unixソケットの一時クラスタだけで検証する。
unset PGSERVICE PGSERVICEFILE PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGOPTIONS
individual_test_dir=$(mktemp -d /private/tmp/kondate-individual-plans.XXXXXX)
individual_pg_bin=$(pg_config --bindir)
"$individual_pg_bin/initdb" -D "$individual_test_dir/data" -A trust --no-locale -E UTF8 > "$individual_test_dir/init.log"
trap '"$individual_pg_bin/pg_ctl" -D "$individual_test_dir/data" -m fast stop > "$individual_test_dir/stop.log" 2>&1 || true; printf "検証ログ: %s\n" "$individual_test_dir"' EXIT
"$individual_pg_bin/pg_ctl" -D "$individual_test_dir/data" -l "$individual_test_dir/server.log" -o "-F -k $individual_test_dir -c listen_addresses=''" start > "$individual_test_dir/start.log"
individual_psql=("$individual_pg_bin/psql" -X -w -v ON_ERROR_STOP=1 -q -h "$individual_test_dir" -p 5432 -U "$(id -un)" -d postgres)
"${individual_psql[@]}" -f tests/sql/authRealtimeFixture.sql > "$individual_test_dir/migrations.log" 2>&1
for migration in supabase/migrations/*.sql; do
  if [[ "$migration" == *20261213000000_individual_plans_thirty_day_trial.sql ]]; then
    "${individual_psql[@]}" >> "$individual_test_dir/migrations.log" 2>&1 <<'SQL'
insert into auth.users(id,email) values('10000000-0000-4000-8000-000000000120','legacy-trial@example.test');
create table individual_test_legacy as select t.* from household_free_trials t join profiles p on p.household_id=t.household_id where p.id='10000000-0000-4000-8000-000000000120';
SQL
  fi
  if ! "${individual_psql[@]}" --single-transaction -f "$migration" >> "$individual_test_dir/migrations.log" 2>&1; then
    tail -70 "$individual_test_dir/migrations.log"
    exit 1
  fi
done
if ! "${individual_psql[@]}" --single-transaction -f tests/sql/individualPlans.sql > "$individual_test_dir/assertions.log" 2>&1; then
  tail -90 "$individual_test_dir/assertions.log"
  exit 1
fi
if ! "${individual_psql[@]}" --single-transaction -f tests/sql/recipePhotoUnlimited.sql >> "$individual_test_dir/assertions.log" 2>&1; then
  tail -90 "$individual_test_dir/assertions.log"
  exit 1
fi
if ! "${individual_psql[@]}" --single-transaction -f tests/sql/paidPhotoTrialUpgrade.sql >> "$individual_test_dir/assertions.log" 2>&1; then
  tail -90 "$individual_test_dir/assertions.log"
  exit 1
fi
rg 'PASS:' "$individual_test_dir/assertions.log"
printf '個人・家族プランと30日無料体験のDB検証完了\n'
