-- scripts/test-individual-plans-db.sh が作成した一時DBだけで実行する。
create function pg_temp.check_true(value boolean,label text) returns void language plpgsql as $$
begin if value is not true then raise exception 'FAIL: %',label; end if; raise notice 'PASS: %',label; end;
$$;
create function pg_temp.expect_error(statement text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when insufficient_privilege then raise notice 'PASS: 権限のない操作を拒否'; return;
  end;
  raise exception 'FAIL: expected permission rejection';
end;
$$;
\set owner '10000000-0000-4000-8000-000000000191'
\set member '10000000-0000-4000-8000-000000000192'
reset role;
select set_config('request.jwt.claim.sub','',false);
insert into auth.users(id,email) values(:'owner','photo-owner@example.test'),(:'member','photo-member@example.test');
select household_id as home from profiles where id=:'owner' \gset
insert into household_invites(household_id,created_by,invite_token) values(:'home',:'owner','20000000-0000-4000-8000-000000000191');
set role authenticated;
select set_config('request.jwt.claim.sub',:'member',false);
select accept_household_invite('20000000-0000-4000-8000-000000000191');
reset role;
select set_config('request.jwt.claim.sub','',false);
-- 日次枠の初期化もこの一時DB内だけで行う。
update recipe_photo_import_daily_totals set request_count=0;
set role service_role;
select reserve_recipe_photo_import_quota(:'owner') as q \gset
select finish_recipe_photo_import_quota(:'owner',(:'q'::jsonb->>'reservationId')::uuid,true);
select reserve_recipe_photo_import_quota(:'owner') as q \gset
select finish_recipe_photo_import_quota(:'owner',(:'q'::jsonb->>'reservationId')::uuid,true);
select reserve_recipe_photo_import_quota(:'owner') as q \gset
select finish_recipe_photo_import_quota(:'owner',(:'q'::jsonb->>'reservationId')::uuid,true);
select pg_temp.check_true(reserve_recipe_photo_import_quota(:'owner')->>'error'='photo_import_free_limit','例外なしは3回で停止');
reset role;
insert into kondate_private.recipe_photo_unlimited_users(user_id) values(:'owner');
select pg_temp.check_true((select relrowsecurity from pg_class where oid='kondate_private.recipe_photo_unlimited_users'::regclass),'例外台帳のRLS有効');
select pg_temp.check_true(not (select prosecdef from pg_proc where oid='public.reserve_recipe_photo_import_quota(uuid)'::regprocedure),'予約関数は呼び出し元権限のまま');
set role anon;
select pg_temp.expect_error('select * from kondate_private.recipe_photo_unlimited_users');
select pg_temp.expect_error(format('select reserve_recipe_photo_import_quota(%L)',:'owner'));
reset role;
set role authenticated;
select pg_temp.expect_error('select * from kondate_private.recipe_photo_unlimited_users');
select pg_temp.expect_error(format('insert into kondate_private.recipe_photo_unlimited_users(user_id) values(%L)',:'member'));
select pg_temp.expect_error(format('select reserve_recipe_photo_import_quota(%L)',:'owner'));
reset role;
set role service_role;
select pg_temp.expect_error(format('insert into kondate_private.recipe_photo_unlimited_users(user_id) values(%L)',:'member'));
select pg_temp.expect_error('delete from kondate_private.recipe_photo_unlimited_users');
select set_config('photo.test_owner',:'owner',false);
do $$
declare q jsonb; owner_id uuid := current_setting('photo.test_owner')::uuid;
begin
  for i in 1..31 loop
    q := public.reserve_recipe_photo_import_quota(owner_id);
    perform pg_temp.check_true(q->>'tier'='unlimited' and q->'limit'='null'::jsonb and q->'remaining'='null'::jsonb,'対象本人は無料3回使用後も月30回を超えて成功 '||i);
    perform pg_temp.check_true(public.finish_recipe_photo_import_quota(owner_id,(q->>'reservationId')::uuid,true),'無制限でも成功を記録');
  end loop;
end;
$$;
select reserve_recipe_photo_import_quota(:'member') as q \gset
select pg_temp.check_true(:'q'::jsonb->>'tier'='free' and (:'q'::jsonb->>'remaining')::int=2,'同居人は無制限にならず無料枠を維持');
select finish_recipe_photo_import_quota(:'member',(:'q'::jsonb->>'reservationId')::uuid,false);
reset role;
update household_subscriptions set plan_id='family_monthly',status='active',current_period_end=now()+interval '1 month',billing_user_id=:'owner' where household_id=:'home';
update recipe_photo_import_daily_totals set request_count=0;
set role service_role;
select reserve_recipe_photo_import_quota(:'member') as q \gset
select pg_temp.check_true((:'q'::jsonb->>'remaining')::int=29,'本人の無制限利用は家族の月30回枠を消費しない');
select finish_recipe_photo_import_quota(:'member',(:'q'::jsonb->>'reservationId')::uuid,true);
select set_config('photo.test_member',:'member',false);
do $$
declare q jsonb; member_id uuid := current_setting('photo.test_member')::uuid;
begin
  for i in 1..29 loop
    q:=public.reserve_recipe_photo_import_quota(member_id);
    perform pg_temp.check_true(public.finish_recipe_photo_import_quota(member_id,(q->>'reservationId')::uuid,true),'通常の家族枠を消費');
  end loop;
end;
$$;
select pg_temp.check_true(reserve_recipe_photo_import_quota(:'member')->>'error'='photo_import_monthly_limit','他の家族は30回で停止');
select reserve_recipe_photo_import_quota(:'owner') as q \gset
select pg_temp.check_true(:'q'::jsonb->>'tier'='unlimited','家族枠を使い切っても本人の例外は有効');
select finish_recipe_photo_import_quota(:'owner',(:'q'::jsonb->>'reservationId')::uuid,false);
select pg_temp.check_true((select state='failed' from recipe_photo_import_requests where id=(:'q'::jsonb->>'reservationId')::uuid),'無制限でも失敗を記録');
reset role;
select count(*) as before_count from recipe_photo_import_requests \gset
update recipe_photo_import_daily_totals set request_count=50;
set role service_role;
select pg_temp.check_true(reserve_recipe_photo_import_quota(:'owner')->>'error'='photo_import_service_limit','本人も全体50回の日次上限で停止');
reset role;
select pg_temp.check_true((select count(*)=:'before_count'::int from recipe_photo_import_requests),'全体上限拒否時に予約を作らない');
update recipe_photo_import_daily_totals set request_count=0;
update household_subscriptions set plan_id='individual_monthly',billing_user_id=:'member' where household_id=:'home';
update household_free_trials set expires_at=now(),started_at=now()-interval '720 hours' where household_id=:'home';
set role service_role;
select pg_temp.check_true(reserve_recipe_photo_import_quota(:'owner')->>'error'='family_access_required','無制限でも他人の個人契約の利用権限を迂回しない');
reset role;
update household_subscriptions set plan_id='family_monthly' where household_id=:'home';
delete from kondate_private.recipe_photo_unlimited_users where user_id=:'owner';
set role service_role;
select pg_temp.check_true(reserve_recipe_photo_import_quota(:'owner')->>'error'='photo_import_monthly_limit','例外解除後は使用済みの家族枠を維持');
reset role;
