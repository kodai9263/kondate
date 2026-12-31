-- 一時DBで、体験期間が残ったまま有料へ切り替えた際の権限を確認する。
create function pg_temp.check_true(value boolean,label text) returns void language plpgsql as $$
begin if value is not true then raise exception 'FAIL: %',label; end if; raise notice 'PASS: %',label; end;
$$;
\set owner '10000000-0000-4000-8000-000000000291'
\set member '10000000-0000-4000-8000-000000000292'
insert into auth.users(id,email) values(:'owner','upgrade-owner@example.test'),(:'member','upgrade-member@example.test');
select household_id as home from profiles where id=:'owner' \gset
insert into household_invites(household_id,created_by,invite_token) values(:'home',:'owner','20000000-0000-4000-8000-000000000291');
set role authenticated;
select set_config('request.jwt.claim.sub',:'member',false);
select accept_household_invite('20000000-0000-4000-8000-000000000291');
select pg_temp.check_true((get_household_access()->>'canShare')::boolean and not (get_household_access()->>'canPurchase')::boolean,'体験中の登録済み家族は共有できるが新規契約はできない');
select set_config('request.jwt.claim.sub',:'owner',false);
select pg_temp.check_true((get_household_access()->>'canPurchase')::boolean and not (get_household_access()->>'canImportPhotos')::boolean,'体験中の本人は購入できるが写真取り込みはできない');
reset role;
select count(*) as before_count from recipe_photo_import_requests \gset
select coalesce(sum(request_count),0) as before_global from recipe_photo_import_daily_totals \gset
set role service_role;
select pg_temp.check_true(reserve_recipe_photo_import_quota(:'owner')->>'error'='photo_import_paid_required','無料体験は写真の予約前に拒否');
reset role;
select pg_temp.check_true((select count(*)=:'before_count'::int from recipe_photo_import_requests) and (select coalesce(sum(request_count),0)=:'before_global'::int from recipe_photo_import_daily_totals),'無料拒否は個人の履歴も全体回数も消費しない');
update recipe_photo_import_daily_totals set request_count=0;
select set_config('upgrade.home',:'home',false);
select set_config('upgrade.owner',:'owner',false);
select set_config('upgrade.member',:'member',false);
do $$
declare p text; a jsonb; q jsonb; h uuid:=current_setting('upgrade.home')::uuid; u uuid:=current_setting('upgrade.owner')::uuid; m uuid:=current_setting('upgrade.member')::uuid;
begin
  foreach p in array array['individual_monthly','individual_yearly','family_monthly','family_yearly'] loop
    update public.household_subscriptions set plan_id=p,status='active',current_period_end=now()+interval '1 month',billing_user_id=u where household_id=h;
    a:=kondate_private.access_for_user(u);
    perform pg_temp.check_true((a->>'trialActive')::boolean and (a->>'hasPaidPlan')::boolean and not (a->>'canPurchase')::boolean and (a->>'canImportPhotos')::boolean,p||'は残り体験期間があっても有料写真を許可・重複購入を拒否');
    q:=reserve_recipe_photo_import_quota(u);
    perform pg_temp.check_true(q->>'tier'='family' and (q->>'remaining')::int=29,p||'の通常枠は月30回');
    perform pg_temp.check_true(finish_recipe_photo_import_quota(u,(q->>'reservationId')::uuid,false),'失敗は回数を返す');
    a:=kondate_private.access_for_user(m);
    if p like 'individual_%' then
      perform pg_temp.check_true(not (a->>'canAccess')::boolean and not (a->>'canImportPhotos')::boolean and not kondate_private.household_can_share(h),'個人へ切替後は残り無料体験を使って家族共有しない');
      perform pg_temp.check_true(reserve_recipe_photo_import_quota(m)->>'error'='family_access_required','個人契約は他の家族の写真を拒否');
    else
      perform pg_temp.check_true((a->>'canAccess')::boolean and (a->>'canImportPhotos')::boolean and kondate_private.household_can_share(h),'家族へ切替後は共有と家族の写真を許可');
    end if;
  end loop;
  update public.household_subscriptions set status='trialing' where household_id=h;
  perform pg_temp.check_true(reserve_recipe_photo_import_quota(u)->>'error'='photo_import_paid_required','決済サービスの無料試用も写真の課金条件を満たさない');
  update public.household_subscriptions set status='active',current_period_end=null where household_id=h;
  perform pg_temp.check_true(reserve_recipe_photo_import_quota(u)->>'error'='photo_import_paid_required','期限不明は写真を許可しない');
  update public.household_subscriptions set current_period_end=now() where household_id=h;
  perform pg_temp.check_true(reserve_recipe_photo_import_quota(u)->>'error'='photo_import_paid_required','期限ちょうどに写真を拒否');
  update public.household_subscriptions set current_period_end=now()+interval '1 month',cancel_at_period_end=true where household_id=h;
  perform pg_temp.check_true((kondate_private.access_for_user(u)->>'canImportPhotos')::boolean,'解約予約でも支払済みの期間内は写真を利用可能');
end;
$$;
