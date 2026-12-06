\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
('10000000-0000-4000-8000-000000000111','photo-origin-owner@example.test'),
('10000000-0000-4000-8000-000000000112','photo-origin-other@example.test');
insert into public.recipe_permission_owner(user_id) values('10000000-0000-4000-8000-000000000111');
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000111',false);

do $$
declare
  rid uuid := '20000000-0000-4000-8000-000000000111';
  request_id uuid := '30000000-0000-4000-8000-000000000111';
  f jsonb := '{"name":"写真から卵焼き","side":"味噌汁","cookMinutes":15,"servings":2,"proteinSource":"egg","ingredients":"卵 2個","morning":"卵を溶く","steps":"加熱する","importMethod":"photo"}';
  snapshot jsonb;
begin
  perform public.save_household_recipe_editor(rid,request_id,null,f);
  if not exists(select 1 from public.recipes where id=rid and meta->>'import_method'='photo' and meta->>'import_visibility'='household') then raise exception 'photo_origin_missing'; end if;
  snapshot := public.household_recipe_editor(rid);
  if snapshot->'fields'->>'importMethod' is distinct from 'photo' then raise exception 'photo_origin_not_reloaded'; end if;
  -- 同一保存IDの再送では本文も来歴も変化しない。
  perform public.save_household_recipe_editor(rid,request_id,null,'{}');
  if public.household_recipe_editor(rid) is distinct from snapshot then raise exception 'photo_retry_changed_recipe'; end if;
  -- 来歴を送らない旧画面からの通常編集でも既存metaは残る。
  perform public.save_household_recipe_editor(rid,gen_random_uuid(),snapshot->>'revision',(f-'importMethod')||'{"name":"写真から卵焼き・修正"}');
  if public.household_recipe_editor(rid)->'fields'->>'importMethod' is distinct from 'photo' then raise exception 'photo_origin_lost_on_edit'; end if;
  begin
    perform public.save_household_recipe_editor(rid,gen_random_uuid(),snapshot->>'revision',f);
    raise exception 'stale_photo_edit_accepted';
  exception when raise_exception then if sqlerrm<>'recipe_changed' then raise; end if; end;
  begin
    perform public.recipe_publication_preview(rid);
    raise exception 'photo_publication_accepted';
  exception when raise_exception then if sqlerrm<>'publication_not_original' then raise; end if; end;
end $$;
-- 通常利用者はmetaを直接更新できない。保守操作で消した場合も公開禁止を維持する。
reset role;
update public.recipes set meta=meta-array['import_method','import_visibility'] where id='20000000-0000-4000-8000-000000000111';
set role authenticated;
do $$ declare rid uuid := '20000000-0000-4000-8000-000000000111'; begin
  begin
    perform public.recipe_publication_preview(rid);
    raise exception 'erased_photo_origin_publication_accepted';
  exception when raise_exception then if sqlerrm<>'publication_not_original' then raise; end if; end;
  begin
    perform public.publish_original_recipe(rid,'unused',0,true);
    raise exception 'erased_photo_origin_publish_accepted';
  exception when raise_exception then if sqlerrm<>'publication_not_original' then raise; end if; end;
end $$;

do $$
declare
  rid uuid := '20000000-0000-4000-8000-000000000113';
  f jsonb := '{"name":"URLからの料理","side":"副菜を残す","cookMinutes":20,"servings":2,"proteinSource":"egg","ingredients":"卵 2個","morning":"下準備を残す","steps":"加熱する"}';
  origin jsonb := '{"sourceUrl":"https://www.kikkoman.co.jp/homecook/search/recipe/00002478/","sourceServingsText":"2人分","importConfirmed":"yes"}';
  snapshot jsonb;
  previous_meta jsonb;
begin
  perform public.save_household_recipe_editor(rid,gen_random_uuid(),null,f||origin);
end $$;
reset role;
update public.recipes set meta=meta||'{"private_note":"家族用メモ","unrelated_setting":true}' where id='20000000-0000-4000-8000-000000000113';
set role authenticated;
do $$
declare
  rid uuid := '20000000-0000-4000-8000-000000000113';
  f jsonb := '{"name":"URLからの料理","side":"副菜を残す","cookMinutes":20,"servings":2,"proteinSource":"egg","ingredients":"卵 2個","morning":"下準備を残す","steps":"加熱する"}';
  origin jsonb := '{"sourceUrl":"https://www.kikkoman.co.jp/homecook/search/recipe/00002478/","sourceServingsText":"2人分","importConfirmed":"yes"}';
  snapshot jsonb;
  previous_meta jsonb;
begin
  snapshot:=public.household_recipe_editor(rid);
  if snapshot->'fields' ? 'importMethod' then raise exception 'url_reloaded_as_photo'; end if;
  select meta into previous_meta from public.recipes where id=rid;
  perform public.save_household_recipe_editor(rid,gen_random_uuid(),snapshot->>'revision',f||'{"name":"通常編集後"}');
  if not exists(select 1 from public.recipes where id=rid and meta->>'source_url'=previous_meta->>'source_url' and meta->>'source_name'='キッコーマン' and meta->>'source_servings_text'='2人分' and meta->>'import_method'='kikkoman-structured-v1') then raise exception 'url_origin_lost_on_manual_edit'; end if;
  snapshot:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_editor(rid,gen_random_uuid(),snapshot->>'revision',f||'{"name":"写真に置き換え","importMethod":"photo"}');
  if exists(select 1 from public.recipes where id=rid and meta ?| array['source_url','source_name','source_servings_text']) then raise exception 'old_url_metadata_remains'; end if;
  if not exists(select 1 from public.recipes where id=rid and meta->>'import_method'='photo' and meta->>'import_visibility'='household' and meta->>'private_note'='家族用メモ' and meta->>'unrelated_setting'='true' and meta->>'side'='副菜を残す') then raise exception 'unrelated_meta_lost'; end if;
  if public.household_recipe_editor(rid)->'fields'->>'morning' is distinct from '下準備を残す' then raise exception 'morning_lost'; end if;
  -- 新しいURL取り込みで置き換えた場合はURLの来歴へ戻り、公開禁止は維持される。
  snapshot:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_editor(rid,gen_random_uuid(),snapshot->>'revision',f||origin);
  if public.household_recipe_editor(rid)->'fields' ? 'importMethod' then raise exception 'photo_marker_remained_after_url'; end if;
  if not exists(select 1 from public.recipes where id=rid and meta->>'source_url'=origin->>'sourceUrl' and meta->>'import_method'='kikkoman-structured-v1') then raise exception 'new_url_origin_missing'; end if;
  begin perform public.recipe_publication_preview(rid); raise exception 'url_photo_history_publication_accepted';
  exception when raise_exception then if sqlerrm<>'publication_not_original' then raise; end if; end;
end $$;

do $$
declare
  f jsonb := '{"name":"不正来歴検証","side":"","cookMinutes":20,"servings":2,"proteinSource":"egg","ingredients":"卵 2個","morning":"","steps":"加熱する"}';
  invalid_origin jsonb;
begin
  foreach invalid_origin in array array[
    '{"importMethod":"manual"}'::jsonb, '{"importMethod":null}'::jsonb,
    '{"importMethod":"photo","sourceUrl":"https://www.kikkoman.co.jp/homecook/search/recipe/00002478/","sourceServingsText":"2人分","importConfirmed":"yes"}'::jsonb,
    '{"importMethod":"photo","sourceServingsText":"2人分"}'::jsonb,
    '{"importMethod":"photo","importConfirmed":"yes"}'::jsonb
  ] loop
    begin
      perform public.save_household_recipe_editor('20000000-0000-4000-8000-000000000114',gen_random_uuid(),null,f||invalid_origin);
      raise exception 'invalid_photo_origin_accepted';
    exception when raise_exception then if sqlerrm<>'invalid_recipe' then raise; end if; end;
  end loop;
  if exists(select 1 from public.recipes where id='20000000-0000-4000-8000-000000000114') then raise exception 'partial_photo_save'; end if;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000112',false);
do $$ begin
  begin perform public.save_household_recipe_editor('20000000-0000-4000-8000-000000000111',gen_random_uuid(),null,'{"importMethod":"photo"}'); raise exception 'other_family_photo_write';
  exception when raise_exception then if sqlerrm<>'recipe_not_found' then raise; end if; end;
end $$;
reset role;
rollback;
select '写真来歴・再試行・版検証・出典消去後も公開不可・URL誤表示防止・既存meta保持・別家庭拒否: 成功' as result;
