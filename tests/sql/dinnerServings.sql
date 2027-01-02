create function pg_temp.check_true(value boolean, label text) returns void language plpgsql as $$
begin if value is not true then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end; $$;
create function pg_temp.expect_error(statement text, expected text) returns void language plpgsql as $$
begin
  begin execute statement; exception when others then
    if position(expected in sqlerrm) = 0 then raise; end if;
    raise notice 'PASS: rejected %', expected; return;
  end;
  raise exception 'FAIL: expected %', expected;
end; $$;

insert into auth.users(id, email) values
  ('10000000-0000-4000-8000-000000000101', 'dinner-owner@example.test'),
  ('10000000-0000-4000-8000-000000000102', 'dinner-other@example.test'),
  ('10000000-0000-4000-8000-000000000103', 'dinner-member@example.test');
select household_id as home from profiles where id = '10000000-0000-4000-8000-000000000101' \gset
select household_id as other_home from profiles where id = '10000000-0000-4000-8000-000000000102' \gset
select (clock_timestamp() at time zone 'Asia/Tokyo')::date as today \gset
select id as recipe from recipes where household_id is null and category <> 'breakfast' and archived_at is null limit 1 \gset

set role anon;
select pg_temp.expect_error('select * from household_dinner_servings', 'permission denied');
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,2,1)', :'today'), 'permission denied');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000101', false);
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,2,1)', :'today'), 'paid_plan_required');
select configure_first_week(:'today', 2, 3, '{}');
insert into household_invites(household_id, created_by, invite_token)
  values(:'home', '10000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000101');
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000103', false);
select accept_household_invite('20000000-0000-4000-8000-000000000101');
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000101', false);
select pg_temp.check_true((save_today_dinner_servings(:'today', 2, 2)->'override') = '{"adultCount":2,"childCount":2}'::jsonb, '変更した日の人数を保存する');
select pg_temp.check_true((select adult_count = 2 and child_count = 2 from household_dinner_servings where date = :'today'), '再取得しても人数を保持する');
select pg_temp.check_true((select adult_count = 2 and child_count = 3 from household_settings where household_id = :'home'), '通常の家族設定を変更しない');
select pg_temp.check_true((select count(*) = 0 from household_dinner_servings where date = :'today'::date + 1), '翌日に人数を持ち越さない');
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,2,1)', :'today'::date + 1), 'dinner_date_changed');
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,2,1)', :'today'::date - 1), 'dinner_date_changed');
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,0,1)', :'today'), 'invalid_dinner_servings');
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,2,null)', :'today'), 'invalid_dinner_servings');
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,null,2)', :'today'), 'invalid_dinner_servings');
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,2,11)', :'today'), 'invalid_dinner_servings');
select pg_temp.expect_error('update household_dinner_servings set child_count = 0', 'permission denied');
select pg_temp.expect_error('delete from household_dinner_servings', 'permission denied');

insert into plan_entries(household_id, date, meal_type, recipe_id, servings)
  values(:'home', :'today', 'dinner', :'recipe', 4);
update plan_entries set servings = 6 where household_id = :'home' and date = :'today';
select pg_temp.check_true((select child_count = 2 from household_dinner_servings where date = :'today'), '献立再保存で日別人数を上書きしない');
select pg_temp.check_true((select dp.servings_base = r.servings_base from v_daily_plan dp join recipes r on r.id = dp.recipe_id where dp.date = :'today' and dp.meal_type = 'dinner'), '今日の表示にレシピの実際の基準人数を渡す');

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000103', false);
select pg_temp.check_true((select child_count = 2 from household_dinner_servings where date = :'today'), '共有中の別家族端末でも同じ日別人数を読める');
select save_today_dinner_servings(:'today', 2, 1);
select pg_temp.check_true((select child_count = 1 from household_dinner_servings where date = :'today'), '共有中の家族からも今日の人数を更新できる');

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000102', false);
select pg_temp.check_true((select count(*) = 0 from household_dinner_servings), '別家庭の日別人数は読めない');
select configure_first_week(:'today', 2, 0, '{}');
select save_today_dinner_servings(:'today', 1, 0);
select pg_temp.check_true((select count(*) = 1 from household_dinner_servings where household_id = :'other_home'), '保存先家庭を認証ユーザーから決める');

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000101', false);
select pg_temp.check_true((select child_count = 1 from household_dinner_servings where date = :'today'), '別家庭の保存で自分の人数を変更されない');
select pg_temp.check_true((save_today_dinner_servings(:'today', 2, 3)->'override') = 'null'::jsonb, '設定と同じ人数を選んだら通常に戻す');
select pg_temp.check_true((select count(*) = 0 from household_dinner_servings), '通常に戻した日は上書き設定を残さない');
select save_today_dinner_servings(:'today', 1, 0);
select pg_temp.check_true((save_today_dinner_servings(:'today', null, null)->'override') = 'null'::jsonb, '解除操作でも通常に戻る');
select save_today_dinner_servings(:'today', 1, 0);
reset role;

update household_free_trials set started_at = now() - interval '720 hours', expires_at = now() where household_id = :'home';
set role authenticated;
select pg_temp.expect_error(format('select save_today_dinner_servings(%L,2,1)', :'today'), 'paid_plan_required');
select pg_temp.check_true((select adult_count = 1 from household_dinner_servings where date = :'today'), '体験終了で保存済み設定は失わない');
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000103', false);
select pg_temp.check_true((select count(*) = 0 from household_dinner_servings), '共有権限が終わった家族には人数も返さない');
reset role;
