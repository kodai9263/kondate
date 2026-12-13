-- 一時DB専用。古い通知が新しい個人契約を家族契約へ戻せないことを確認する。
create function pg_temp.check_true(value boolean,label text) returns void language plpgsql as $$
begin if value is not true then raise exception 'FAIL: %',label; end if; raise notice 'PASS: %',label; end;
$$;
create function pg_temp.expect_error(statement text,expected text) returns void language plpgsql as $$
begin begin execute statement; exception when others then
  if position(expected in sqlerrm)=0 then raise; end if; raise notice 'PASS: rejected %',expected; return;
end; raise exception 'FAIL: expected rejection %',expected; end;
$$;
\set owner '10000000-0000-4000-8000-000000000141'
insert into auth.users(id,email) values(:'owner','stripe-owner@example.test');
select household_id as home from profiles where id=:'owner' \gset
update household_free_trials set started_at=now()-interval '720 hours',expires_at=now() where household_id=:'home';
select jsonb_build_object('household_id',:'home','plan_id','family_yearly','status','active','stripe_customer_id','cus_test',
  'stripe_subscription_id','sub_current','current_period_end',now()+interval '1 year','cancel_at_period_end',false,
  'billing_user_id',:'owner') as family_record \gset
select :'family_record'::jsonb||jsonb_build_object('plan_id','individual_monthly','current_period_end',now()+interval '1 month') as individual_record \gset
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select pg_temp.expect_error(format('select claim_household_stripe_sync(%L)',:'home'),'permission denied');
select pg_temp.expect_error(format('select apply_household_stripe_sync(gen_random_uuid(),%L)',:'individual_record'),'permission denied');
reset role;
set role service_role;
select claim_household_stripe_sync(:'home') as initial_token \gset
select pg_temp.check_true(apply_household_stripe_sync(:'initial_token',:'family_record'::jsonb||jsonb_build_object('status','canceled','current_period_end',now())),'契約ID未登録なら終了通知も初回保存できる');
select claim_household_stripe_sync(:'home') as old_token \gset
select claim_household_stripe_sync(:'home') as new_token \gset
select pg_temp.check_true(apply_household_stripe_sync(:'new_token',:'individual_record'),'最新世代の個人契約を反映');
select pg_temp.expect_error(format('select apply_household_stripe_sync(%L,%L)',:'old_token',:'family_record'),'stripe_sync_superseded');
select pg_temp.check_true((select plan_id='individual_monthly' and billing_user_id=:'owner' from household_subscriptions where household_id=:'home'),'個人プランと購入者を維持');
select pg_temp.check_true(not apply_household_stripe_sync(:'new_token',:'family_record'),'消費済み世代は再利用できない');
select claim_household_stripe_sync(:'home') as upgrade_token \gset
select pg_temp.check_true(apply_household_stripe_sync(:'upgrade_token',:'family_record'),'新しい家族契約への変更は許可');
select claim_household_stripe_sync(:'home') as old_cancel_token \gset
select pg_temp.check_true(not apply_household_stripe_sync(:'old_cancel_token',:'family_record'::jsonb||
  jsonb_build_object('stripe_subscription_id','sub_previous','status','canceled','current_period_end',now())),'別の旧契約の終了通知で現契約を停止しない');
select claim_household_stripe_sync(:'home') as cancel_token \gset
select pg_temp.check_true(apply_household_stripe_sync(:'cancel_token',:'family_record'::jsonb||jsonb_build_object('status','canceled','current_period_end',now())),'現契約の終了通知は反映');
-- 新契約の取得中に旧別契約の終了通知が届いても、新契約の再送で回復する。
select claim_household_stripe_sync(:'home') as new_contract_token \gset
select claim_household_stripe_sync(:'home') as old_contract_token \gset
select pg_temp.check_true(apply_household_stripe_sync(:'old_contract_token',:'family_record'::jsonb||jsonb_build_object('status','canceled','current_period_end',now())),'並行する旧契約終了を先に受信');
select :'individual_record'::jsonb||jsonb_build_object('stripe_subscription_id','sub_replacement') as replacement_record \gset
select pg_temp.expect_error(format('select apply_household_stripe_sync(%L,%L)',:'new_contract_token',:'replacement_record'),'stripe_sync_superseded');
select claim_household_stripe_sync(:'home') as retried_token \gset
select pg_temp.check_true(apply_household_stripe_sync(:'retried_token',:'replacement_record'),'世代競合後の再送で新しい有効契約を反映');
select claim_household_stripe_sync(:'home') as late_cancel_token \gset
select pg_temp.check_true(not apply_household_stripe_sync(:'late_cancel_token',:'family_record'::jsonb||jsonb_build_object('status','canceled','current_period_end',now())),'旧終了の再送は新しい個人契約を変更しない');
select claim_household_stripe_sync(:'home') as personal_cancel_token \gset
select pg_temp.check_true(apply_household_stripe_sync(:'personal_cancel_token',:'replacement_record'::jsonb||jsonb_build_object('status','canceled','current_period_end',now())),'新しい個人契約自身の失効を反映');
select claim_household_stripe_sync(:'home') as old_family_end_token \gset
select pg_temp.check_true(not apply_household_stripe_sync(:'old_family_end_token',:'family_record'::jsonb||jsonb_build_object('status','canceled','current_period_end',now())),'個人失効後も旧家族の終了通知で履歴を巻き戻さない');
select pg_temp.check_true((select plan_id='individual_monthly' and billing_user_id=:'owner' and stripe_subscription_id='sub_replacement' from household_subscriptions where household_id=:'home'),'個人契約終了後の本人固定を維持');
select claim_household_stripe_sync(:'home') as invalid_token \gset
select pg_temp.expect_error(format('select apply_household_stripe_sync(%L,%L)',:'invalid_token',(:'individual_record'::jsonb-'billing_user_id')::text),'individual_subscription_owner_required');
select claim_household_stripe_sync(:'home') as deletion_token \gset
insert into account_deletion_requests(user_id,household_id,last_member) values(:'owner',:'home',true);
select pg_temp.check_true(claim_household_stripe_sync(:'home') is null,'退会受付済み世帯では新たに取得しない');
select pg_temp.check_true(not apply_household_stripe_sync(:'deletion_token',:'family_record'),'取得開始後に退会した世帯へ契約を戻さない');
select pg_temp.check_true(claim_household_stripe_sync('20000000-0000-4000-8000-000000000199') is null,'存在しない世帯の通知を無視');
reset role;
