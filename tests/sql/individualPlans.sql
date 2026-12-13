-- 一時DB専用。実際のRLS・RPC・Realtime配送を登録者と招待者で切り替えて確認する。
create function pg_temp.check_true(value boolean,label text) returns void language plpgsql as $$
begin if value is not true then raise exception 'FAIL: %',label; end if; raise notice 'PASS: %',label; end;
$$;
create function pg_temp.expect_error(statement text,expected text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if position(expected in sqlerrm)=0 then raise; end if;
    raise notice 'PASS: rejected %',expected; return;
  end;
  raise exception 'FAIL: expected rejection %',expected;
end;
$$;
\set owner '10000000-0000-4000-8000-000000000121'
\set buyer '10000000-0000-4000-8000-000000000122'
\set outsider '10000000-0000-4000-8000-000000000123'
\set guest '10000000-0000-4000-8000-000000000124'
\set old_user '10000000-0000-4000-8000-000000000120'
\set invite '20000000-0000-4000-8000-000000000121'
\set guest_invite '20000000-0000-4000-8000-000000000122'
\set pending '20000000-0000-4000-8000-000000000123'

select pg_temp.check_true((select count(*)=1 from household_free_trials t join individual_test_legacy l using(household_id)
  where t.started_at=l.started_at and t.expires_at=l.expires_at and not t.sharing_enabled and t.primary_user_id is null),'既存14日の開始・期限・共有不可を移行後も維持');
set role authenticated;
select set_config('request.jwt.claim.sub',:'old_user',false);
select pg_temp.check_true((get_household_access()->>'trialActive')::boolean and not (get_household_access()->>'canShare')::boolean,'旧14日体験は献立のみ利用可能');
select pg_temp.check_true(not (get_household_access()->>'canPurchase')::boolean,'旧14日の残期間中も購入不可');
select pg_temp.expect_error(format('select kondate_private.access_for_user(%L)',:'owner'),'permission denied');
reset role;
select set_config('request.jwt.claim.sub','',false);
insert into auth.users(id,email) values(:'owner','new-owner@example.test'),(:'buyer','new-buyer@example.test'),(:'outsider','new-other@example.test');
select household_id as home from profiles where id=:'owner' \gset
select household_id as other_home from profiles where id=:'outsider' \gset
-- 後から招待するアカウントの登録日時が古くても、新世帯の代表を変更しない。
update profiles set created_at=now()-interval '20 days' where id=:'buyer';
select pg_temp.check_true((select expires_at=started_at+interval '720 hours' and sharing_enabled from household_free_trials where household_id=:'home'),'新規だけ30日・共有可能');
select pg_temp.check_true((select primary_user_id=:'owner' from household_free_trials where household_id=:'home'),'新世帯の最初の作成者を代表として固定');
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select pg_temp.check_true((get_household_access()->>'canAccess')::boolean and (get_household_access()->>'canPlan')::boolean and (get_household_access()->>'canShare')::boolean,'新規30日体験は献立・共有利用可能');
select pg_temp.check_true(not (get_household_access()->>'hasPaidPlan')::boolean and not (get_household_access()->>'canPurchase')::boolean,'カード不要体験中は有料扱いせず購入させない');
select configure_first_week(current_date,4,3,'{}');
insert into household_invites(household_id,created_by,invite_token) values(:'home',:'owner',:'invite'),(:'home',:'owner',:'guest_invite'),(:'home',:'owner',:'pending');
select set_config('request.jwt.claim.sub',:'buyer',false);
select accept_household_invite(:'invite');
select pg_temp.check_true((get_household_access()->>'canShare')::boolean,'登録済みの招待者も体験中に共有できる');
reset role;
select set_config('request.jwt.claim.sub','',false);
insert into auth.users(id,is_anonymous,raw_user_meta_data) values(:'guest',true,jsonb_build_object('family_invite_token',:'guest_invite'));
insert into recipes(household_id,name) values(:'home','個人と家族の保存料理') returning id as recipe_id \gset
insert into recipe_steps(recipe_id,phase,position,text) values(:'recipe_id','evening',0,'材料を混ぜる') returning id as step_id \gset
insert into plan_entries(household_id,date,meal_type,recipe_id) values(:'home',current_date,'dinner',:'recipe_id') returning id as plan_id \gset
insert into shopping_lists(household_id,week_start) values(:'home',current_date) returning id as list_id \gset
insert into shopping_items(list_id,name,source) values(:'list_id','豆腐','manual') returning id as item_id \gset
insert into realtime.messages values('broadcast');
set role authenticated;
select set_config('request.jwt.claim.sub',:'guest',false);
select set_config('request.jwt.claim.is_anonymous','true',false);
select pg_temp.check_true((get_household_access()->>'canPlan')::boolean and (get_household_access()->>'trialActive')::boolean,'新30日は匿名招待者も献立利用可能');
select pg_temp.check_true(not (get_household_access()->>'canPurchase')::boolean,'匿名招待者は購入できない');
select pg_temp.check_true(set_task_checked(:'plan_id',:'step_id',true),'匿名招待者が体験中のタスクを更新できる');
select pg_temp.check_true(set_manual_shopping_item_checked(:'item_id',true),'匿名招待者が体験中の買い物を更新できる');
select set_config('realtime.topic','shopping-list:'||:'list_id'||':member:'||:'guest',false);
select pg_temp.check_true((select count(*)=1 from realtime.messages),'体験中の本人専用チャンネルを購読できる');
reset role;
set role service_role;
select reserve_recipe_photo_import_quota(:'owner') as q1 \gset
select finish_recipe_photo_import_quota(:'owner',(:'q1'::jsonb->>'reservationId')::uuid,true);
select reserve_recipe_photo_import_quota(:'owner') as q2 \gset
select finish_recipe_photo_import_quota(:'owner',(:'q2'::jsonb->>'reservationId')::uuid,true);
select reserve_recipe_photo_import_quota(:'owner') as q3 \gset
select finish_recipe_photo_import_quota(:'owner',(:'q3'::jsonb->>'reservationId')::uuid,true);
select pg_temp.check_true(:'q1'::jsonb->>'tier'='free' and reserve_recipe_photo_import_quota(:'owner')->>'error'='photo_import_free_limit','30日無料体験の写真取り込みは初回3回');
reset role;
select set_config('request.jwt.claim.sub','',false);
-- 終了時刻と同時刻は無料対象外。世帯のレコードを保持したまま停止する。
update household_free_trials set started_at=now()-interval '720 hours',expires_at=now() where household_id=:'home';
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select set_config('request.jwt.claim.is_anonymous','false',false);
select pg_temp.check_true(not (get_household_access()->>'trialActive')::boolean and not (get_household_access()->>'canPlan')::boolean and (get_household_access()->>'canPurchase')::boolean,'30日終了時刻に計画・共有を停止し本人申込を許可');
select pg_temp.check_true((select count(*)=1 from plan_entries where id=:'plan_id'),'無料終了後も代表者は保存済みデータを閲覧できる');
select set_config('request.jwt.claim.sub',:'buyer',false);
select pg_temp.check_true(not (get_household_access()->>'canAccess')::boolean and not (get_household_access()->>'canPurchase')::boolean,'以前から登録済みの家族を招待しても体験終了後の代表・購入権限を移さない');
select set_config('request.jwt.claim.sub',:'owner',false);
select pg_temp.expect_error(format('select set_task_checked(%L,%L,true)',:'plan_id',:'step_id'),'paid_plan_required');
select pg_temp.expect_error(format('insert into household_invites(household_id,created_by) values(%L,%L)',:'home',:'owner'),'row-level security');
select pg_temp.check_true((select count(*)=0 from get_household_invite(:'pending')),'無料終了後は未使用招待も利用不可');
select set_config('request.jwt.claim.sub',:'guest',false);
select set_config('request.jwt.claim.is_anonymous','true',false);
select pg_temp.check_true(not (get_household_access()->>'canAccess')::boolean and (select count(*)=0 from plan_entries where id=:'plan_id'),'無料終了後の招待者は直接DBからも献立を読めない');
select pg_temp.expect_error(format('update profiles set created_at=now()-interval ''100 years'' where id=%L',:'guest'),'permission denied');
reset role;
select set_config('request.jwt.claim.sub','',false);
select pg_temp.expect_error(format('update household_subscriptions set plan_id=''individual_monthly'',status=''active'' where household_id=%L',:'home'),'individual_subscription_owner_required');
-- 最初の登録者ではない購入者を明示して契約する。
update household_subscriptions set plan_id='individual_monthly',status='active',current_period_end=now()+interval '1 month',billing_user_id=:'buyer' where household_id=:'home';
set role authenticated;
select set_config('request.jwt.claim.sub',:'buyer',false);
select set_config('request.jwt.claim.is_anonymous','false',false);
select pg_temp.check_true((get_household_access()->>'canPlan')::boolean and not (get_household_access()->>'canShare')::boolean and get_household_access()->>'billingUserId'=:'buyer','個人契約は購入者本人だけ利用可能・家族共有不可');
select pg_temp.check_true((select adult_count=4 and child_count=3 from household_settings where household_id=:'home'),'個人プランの判定は食事人数と無関係');
select pg_temp.check_true(not set_task_checked(:'plan_id',:'step_id',false),'個人契約者はクラウドのタスクを更新できる');
select pg_temp.check_true(not (get_household_access()->>'canPurchase')::boolean,'有効な個人契約の重複購入を防ぐ');
select create_household_recipe('旧形式から保存','main',10,'soy',null,'豆腐','温める',100,10,5,5,2,1,100) as legacy_recipe_id \gset
select pg_temp.check_true((select household_id=:'home' and name='旧形式から保存' from recipes where id=:'legacy_recipe_id')
  and (select count(*)=2 from recipe_steps where recipe_id=:'legacy_recipe_id'),'個人契約者は旧14引数RPCでもレシピと手順を保存できる');
select pg_temp.expect_error(format('insert into household_invites(household_id,created_by) values(%L,%L)',:'home',:'buyer'),'row-level security');
select set_config('request.jwt.claim.sub',:'owner',false);
select pg_temp.check_true(not (get_household_access()->>'canAccess')::boolean and (get_household_access()->>'hasPaidPlan')::boolean,'世帯作成者でも別人の個人契約は使えない');
select pg_temp.check_true((select count(*)=0 from recipes where id=:'recipe_id') and (select count(*)=0 from recipe_steps where id=:'step_id'),'招待者には非公開レシピと作り方を返さない');
select pg_temp.check_true((select count(*)=0 from shopping_items where id=:'item_id') and (select count(*)=0 from household_settings where household_id=:'home'),'招待者には買い物・設定も返さない');
select pg_temp.check_true((select count(*)=3 from profiles where household_id=:'home'),'退会確認用のメンバー数は維持');
with changed as (update households set name='停止メンバーによる変更' where id=:'home' returning id) select pg_temp.check_true((select count(*)=0 from changed),'停止メンバーは直接DBから世帯名も変更できない');
update profiles set display_name='表示名の更新' where id=:'owner';
select pg_temp.check_true((select display_name='表示名の更新' from profiles where id=:'owner'),'本人の表示名更新は維持');
select pg_temp.check_true((select plan_id='individual_monthly' from household_billing_access where household_id=:'home'),'停止メンバーも契約案内は確認できる');
select pg_temp.expect_error(format('insert into shopping_lists(household_id,week_start) values(%L,current_date+7)',:'home'),'paid_plan_required');
select pg_temp.expect_error(format('select set_task_checked(%L,%L,true)',:'plan_id',:'step_id'),'paid_plan_required');
select pg_temp.expect_error('select update_current_household_account(''変更'',''変更'',1,0,0,''{}''::text[])','family_access_required');
select pg_temp.expect_error(format('select save_recipe_step_customization(%L,''不正変更'',''不正変更'')',:'recipe_id'),'family_access_required');
select pg_temp.expect_error(format('select reset_recipe_step_customization(%L)',:'recipe_id'),'family_access_required');
select pg_temp.expect_error('select create_household_recipe(''不正保存'',''main'',10,''soy'',null,''豆腐'',''温める'',100,10,5,5,2,1,100)','family_access_required');
select pg_temp.expect_error('select create_household_recipe(''不正保存'',''main'',10,''soy'',null,''豆腐'',''温める'',100,10,5,5,2,1,100,null::text)','family_access_required');
select set_config('realtime.topic','shopping-list:'||:'list_id'||':member:'||:'owner',false);
select pg_temp.check_true((select count(*)=0 from realtime.messages),'停止メンバーの新規Realtime購読を拒否');
reset role;
select set_config('request.jwt.claim.sub','',false);
truncate realtime.test_broadcasts;
set role authenticated;
select set_config('request.jwt.claim.sub',:'buyer',false);
select set_manual_shopping_item_checked(:'item_id',false);
reset role;
select pg_temp.check_true((select count(*)>0 from realtime.test_broadcasts where topic like '%:member:'||:'buyer')
  and (select count(*)=0 from realtime.test_broadcasts where topic like '%:member:'||:'owner' or topic like '%:member:'||:'guest'),'接続済みの旧招待者へも更新内容を配送しない');
set role service_role;
select reserve_recipe_photo_import_quota(:'buyer') as paid_q1 \gset
select finish_recipe_photo_import_quota(:'buyer',(:'paid_q1'::jsonb->>'reservationId')::uuid,true);
select pg_temp.check_true(:'paid_q1'::jsonb->>'tier'='family' and (:'paid_q1'::jsonb->>'remaining')::int=29,'個人有料は既存共通台帳の月30回枠');
select pg_temp.check_true(reserve_recipe_photo_import_quota(:'owner')->>'error'='family_access_required','別人の個人契約枠を利用できない');
reset role;
select set_config('request.jwt.claim.sub','',false);
update household_subscriptions set plan_id='individual_yearly' where household_id=:'home';
set role service_role;
select pg_temp.check_true((reserve_recipe_photo_import_quota(:'buyer')->>'remaining')::int=28,'月払いから年払いに変えても写真回数をリセットしない');
reset role;
update household_subscriptions set status='canceled',current_period_end=now() where household_id=:'home';
set role authenticated;
select set_config('request.jwt.claim.sub',:'buyer',false);
select pg_temp.check_true((get_household_access()->>'canAccess')::boolean and not (get_household_access()->>'canPlan')::boolean and (get_household_access()->>'canPurchase')::boolean,'個人失効後も購入者本人の基本アクセスを維持');
select set_config('request.jwt.claim.sub',:'owner',false);
select pg_temp.check_true(not (get_household_access()->>'canAccess')::boolean,'個人失効後に最初の登録者へ権限を戻さない');
reset role;
select set_config('request.jwt.claim.sub','',false);
update household_subscriptions set plan_id='family_yearly',status='active',current_period_end=now()+interval '1 year' where household_id=:'home';
set role authenticated;
select set_config('request.jwt.claim.sub',:'guest',false);
select set_config('request.jwt.claim.is_anonymous','true',false);
select pg_temp.check_true((get_household_access()->>'canShare')::boolean and (select count(*)=1 from plan_entries where id=:'plan_id'),'家族プランへ変更すると既存データの共有を再開');
select set_config('request.jwt.claim.sub',:'outsider',false);
select set_config('request.jwt.claim.is_anonymous','false',false);
select pg_temp.check_true((select count(*)=0 from plan_entries where id=:'plan_id'),'別世帯には家族プランでも公開しない');
reset role;
select set_config('request.jwt.claim.sub','',false);
-- Apple個人取引は台帳の本人IDを固定し、家族Stripe契約が併存したら共有を維持する。
insert into apple_purchase_accounts(token,user_id,household_id) values('30000000-0000-4000-8000-000000000121',:'buyer',:'home');
select jsonb_build_object('environment','Production','transaction_id','9001','original_transaction_id','9001',
'app_account_token','30000000-0000-4000-8000-000000000121','product_id','app.kyounogohan.mobile.individual.yearly',
'plan_id','individual_yearly','purchased_at',now(),'expires_at',now()+interval '1 year','signed_at',now(),'revoked_at',null,'is_upgraded',false) as apple_tx \gset
set role service_role;
-- 過去の家族取引を残した状態で個人へ変更しても、返金後に所有者を戻さない。
select record_apple_transaction(:'apple_tx'::jsonb||jsonb_build_object('transaction_id','9000','original_transaction_id','9000',
  'product_id','app.kyounogohan.mobile.family.yearly','plan_id','family_yearly','purchased_at',now()-interval '400 days',
  'expires_at',now()-interval '30 days','signed_at',now()-interval '1 day'));
select record_apple_transaction(:'apple_tx');
select pg_temp.check_true((select billing_user_id=:'buyer' and plan_id='individual_yearly' from household_apple_subscriptions where household_id=:'home'),'Apple個人の契約者を署名済み購入アカウントから保存');
select pg_temp.check_true((select plan_id='family_yearly' and provider='none' from household_billing_access where household_id=:'home'),'有効な家族契約とApple個人が併存しても家族共有を維持');
reset role;
update household_subscriptions set status='canceled',current_period_end=now() where household_id=:'home';
set role authenticated;
select set_config('request.jwt.claim.sub',:'buyer',false);
select pg_temp.check_true((get_household_access()->>'canPlan')::boolean and not (get_household_access()->>'canShare')::boolean,'家族契約終了後は有効なApple個人権限を使う');
reset role;
set role service_role;
select record_apple_transaction(:'apple_tx');
select pg_temp.check_true((select count(*)=1 from apple_subscription_transactions where transaction_id='9001'),'Apple個人の購入復元は冪等');
select record_apple_transaction(:'apple_tx'::jsonb||jsonb_build_object('revoked_at',now(),'signed_at',now()+interval '1 second'));
select record_apple_transaction(:'apple_tx');
select pg_temp.check_true(not household_has_active_subscription(:'home'),'返金後に古い個人取引を再送しても復活しない');
select pg_temp.check_true((select plan_id='individual_yearly' and billing_user_id=:'buyer' from household_apple_subscriptions where household_id=:'home'),'失効した旧家族取引が残っていても返金後は最後の個人購入者を保持');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub',:'buyer',false);
select pg_temp.check_true((get_household_access()->>'canAccess')::boolean and not (get_household_access()->>'canPlan')::boolean,'Apple個人の返金後も購入者IDを保持');
select pg_temp.expect_error(format('select kondate_private.refresh_apple_subscription(%L)',:'home'),'permission denied');
reset role;

-- 古い失効Apple家族を優先して、後のStripe個人の購入者を見失わない。
select set_config('request.jwt.claim.sub','',false);
update household_apple_subscriptions set plan_id='family_yearly',status='expired',current_period_end=now()-interval '20 days',billing_user_id=:'owner' where household_id=:'home';
update household_subscriptions set plan_id='individual_yearly',status='canceled',current_period_end=now()-interval '1 day',billing_user_id=:'buyer' where household_id=:'home';
set role authenticated;
select set_config('request.jwt.claim.sub',:'buyer',false);
select pg_temp.check_true(get_household_access()->>'planId'='individual_yearly' and (get_household_access()->>'canAccess')::boolean,'古い失効Apple家族があっても後の個人購入者を維持');
select set_config('request.jwt.claim.sub',:'owner',false);
select pg_temp.check_true(not (get_household_access()->>'canAccess')::boolean,'古いApple契約者へ基本アクセスを戻さない');
reset role;
select set_config('request.jwt.claim.sub','',false);
-- 共有体験の残期間を引き継ぎ、招待解除で初回30日を何度も再取得しない。
insert into auth.users(id,email) values('10000000-0000-4000-8000-000000000125','trial-detach@example.test');
select household_id as trial_home from profiles where id='10000000-0000-4000-8000-000000000125' \gset
update household_free_trials set started_at=now()-interval '10 days',expires_at=now()+interval '20 days' where household_id=:'trial_home';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000125',false);
insert into household_invites(household_id,created_by) values(:'trial_home','10000000-0000-4000-8000-000000000125') returning invite_token as detach_token,id as detach_id \gset
select set_config('request.jwt.claim.sub',:'outsider',false);
select accept_household_invite(:'detach_token');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000125',false);
select revoke_household_invite(:'detach_id');
reset role;
select household_id as detached_home from profiles where id=:'outsider' \gset
select pg_temp.check_true((select t.started_at=original.started_at and t.expires_at=original.expires_at from household_free_trials t cross join household_free_trials original where t.household_id=:'detached_home' and original.household_id=:'trial_home'),'招待解除後の空世帯も元の開始日時・期限を引き継ぐ');
select pg_temp.check_true((select primary_user_id=:'outsider' from household_free_trials where household_id=:'detached_home'),'解除後の空世帯の代表は切り離された本人に固定');

-- 共有体験の代表者が明示的に退会しても、残った登録済み家族は期限後に申込できる。
select set_config('request.jwt.claim.sub','',false);
insert into auth.users(id,email) values('10000000-0000-4000-8000-000000000126','remaining-trial@example.test');
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000125',false);
insert into household_invites(household_id,created_by) values(:'trial_home','10000000-0000-4000-8000-000000000125') returning invite_token as remaining_token \gset
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000126',false);
select accept_household_invite(:'remaining_token');
reset role;
select started_at as before_start,expires_at as before_end from household_free_trials where household_id=:'trial_home' \gset
set role service_role;
select * from begin_account_deletion('10000000-0000-4000-8000-000000000125');
reset role;
select pg_temp.check_true((select primary_user_id='10000000-0000-4000-8000-000000000126' and started_at=:'before_start'::timestamptz and expires_at=:'before_end'::timestamptz from household_free_trials where household_id=:'trial_home'),'代表者退会では登録済み家族へ代表のみ引継ぎ、体験期限は変えない');
select set_config('request.jwt.claim.sub','',false);
update household_free_trials set started_at=now()-interval '720 hours',expires_at=now() where household_id=:'trial_home';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000126',false);
select pg_temp.check_true((get_household_access()->>'canAccess')::boolean and (get_household_access()->>'canPurchase')::boolean,'共有体験の作成者退会後も残存家族が期限後に申込できる');
reset role;
-- 個人契約者の退会は契約や私用データの所有者を他の家族へ移さない。
set role service_role;
select * from begin_account_deletion(:'buyer');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select pg_temp.check_true(get_household_access()->>'billingUserId'=:'buyer' and not (get_household_access()->>'canAccess')::boolean and not (get_household_access()->>'canPurchase')::boolean,'個人契約者退会では非本人へデータ・購入権限を移譲しない');
reset role;
