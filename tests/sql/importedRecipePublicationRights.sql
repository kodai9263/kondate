\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
('10000000-0000-4000-8000-000000000081','rights-owner@example.test'),
('10000000-0000-4000-8000-000000000082','rights-other@example.test');
update public.household_subscriptions set plan_id='family_monthly',status='active',current_period_end=now()+interval '2 days';
create temp table rights_ids(name text primary key,id uuid);
grant all on rights_ids to authenticated;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000081',false);
do $$
declare rid uuid; e jsonb; s jsonb; req uuid; pub uuid; origin jsonb; kind text;
  f jsonb:='{"name":"権利確認の料理","side":"サラダ","servings":4,"cookMinutes":20,"proteinSource":"egg","ingredients":"卵 2個","morning":"混ぜる","steps":"加熱する"}';
begin
  foreach kind in array array['photo','url'] loop
    rid:=gen_random_uuid();
    origin:=case when kind='photo' then '{"importMethod":"photo"}'::jsonb else '{"sourceUrl":"https://www.kikkoman.co.jp/homecook/search/recipe/00002478/","sourceServingsText":"2人分","importConfirmed":"yes"}'::jsonb end;
    perform public.save_household_recipe_with_rights(rid,gen_random_uuid(),null,f||origin,'household',0,false);
    insert into rights_ids values(kind,rid);
    if exists(select 1 from public.recipe_publications where source_recipe_id=rid) then raise exception 'import auto published';end if;
    s:=public.household_recipe_sharing(rid);
    if s->>'canPublish'<>'true' then raise exception 'eligible import blocked: %',s;end if;
    e:=public.household_recipe_editor(rid);
    begin
      perform public.save_household_recipe_with_rights(rid,gen_random_uuid(),e->>'revision',f||origin||'{"name":"未確認の変更"}','community',0,false);
      raise exception 'missing rights accepted';
    exception when raise_exception then if sqlerrm<>'publication_rights_required' then raise;end if;end;
    if public.household_recipe_editor(rid) is distinct from e then raise exception 'missing rights partially saved';end if;
    begin perform public.publish_original_recipe(rid,'unused',0,true);raise exception 'legacy rights bypass';
    exception when raise_exception then if sqlerrm<>'publication_not_original' then raise;end if;end;
    req:=gen_random_uuid();
    perform public.save_household_recipe_with_rights(rid,req,e->>'revision',f||origin,'community',0,true);
    perform public.save_household_recipe_with_rights(rid,req,e->>'revision',f||origin,'community',0,true);
    select public_recipe_id into pub from public.recipe_publications where source_recipe_id=rid;
    insert into rights_ids values(kind||'-first',pub);
    if (select count(*) from public.recipe_publication_versions where source_recipe_id=rid)<>1 then raise exception 'retry duplicate';end if;
    if not exists(select 1 from public.recipes where id=pub and household_id is null and meta->>'household_publication'='true' and not meta ? 'owner_original') then raise exception 'import falsely marked original';end if;
    if (select meta from public.recipes where id=pub) ?| array['import_method','source_url','private_note','editor_request_id','confirmed_by'] then raise exception 'private metadata leaked';end if;
    if (select household_id from public.recipes where id=rid) is null then raise exception 'original moved';end if;
    s:=public.household_recipe_sharing(rid);
    begin perform public.publish_recipe_with_rights(rid,s->>'revision',0,true);raise exception 'stale version accepted';
    exception when raise_exception then if sqlerrm<>'publication_changed' then raise;end if;end;
  end loop;
  begin perform 1 from kondate_private.recipe_publication_rights;raise exception 'audit visible';exception when insufficient_privilege then null;end;
  begin perform kondate_private.publication_origin(rid);raise exception 'private origin exposed';exception when insufficient_privilege then null;end;
end $$;
reset role;
set role anon;
do $$ begin
  if (select count(*) from public.recipes where name='権利確認の料理' and meta->>'household_publication'='true')<>2 then raise exception 'public import missing for guest';end if;
  if exists(select 1 from public.recipes where name='権利確認の料理' and household_id is not null) then raise exception 'private import visible to guest';end if;
end $$;
reset role;
do $$ declare a record; begin
  for a in select * from kondate_private.recipe_publication_rights where source_recipe_id in(select id from rights_ids where name in('photo','url')) loop
    if a.confirmed_by<>'10000000-0000-4000-8000-000000000081' or a.confirmed_at is null or a.confirmation_version<>'recipe-publication-rights-v1' or a.content_revision is distinct from (select source_revision from public.recipe_publications where public_recipe_id=a.public_recipe_id) or a.origin->>'originRecorded'<>'true' then raise exception 'invalid audit';end if;
    if a.origin->'metadata'->>'import_method' not in('photo','kikkoman-structured-v1') then raise exception 'missing audited origin';end if;
  end loop;
  if (select count(*) from kondate_private.recipe_publication_rights where source_recipe_id in(select id from rights_ids where name in('photo','url')))<>2 then raise exception 'missing audit';end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000082',false);
insert into public.plan_entries(household_id,date,meal_type,recipe_id,servings)
select household_id,'2026-12-27','dinner',(select id from rights_ids where name='photo-first'),4 from public.profiles where id='10000000-0000-4000-8000-000000000082';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000082',false);
do $$ declare rid uuid:=(select id from rights_ids where name='photo');begin
  if exists(select 1 from public.recipes where id=rid) then raise exception 'other original exposed';end if;
  begin perform public.publish_recipe_with_rights(rid,'unused',1,true);raise exception 'other rights publish';exception when raise_exception then if sqlerrm<>'publication_not_found' then raise;end if;end;
  begin perform public.save_household_recipe_with_rights(rid,gen_random_uuid(),null,'{}','community',1,true);raise exception 'other rights save';exception when raise_exception then if sqlerrm<>'recipe_not_found' then raise;end if;end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000081',false);
do $$ declare rid uuid:=(select id from rights_ids where name='photo');e jsonb;s jsonb;begin
  e:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_editor(rid,gen_random_uuid(),e->>'revision',jsonb_strip_nulls(e->'fields')||'{"steps":"家庭内だけの変更"}');
  if public.household_recipe_sharing(rid)->>'visibility'<>'community' then raise exception 'same origin withdrew';end if;
  if (select meta->>'steps_text' from public.recipes where id=(select id from rights_ids where name='photo-first'))<>'加熱する' then raise exception 'legacy auto published';end if;
  e:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_with_rights(rid,gen_random_uuid(),e->>'revision',jsonb_strip_nulls(e->'fields'),'community',1,true);
  insert into rights_ids select 'photo-second',public_recipe_id from public.recipe_publications where source_recipe_id=rid;
  if (select id from rights_ids where name='photo-second')=(select id from rights_ids where name='photo-first') then raise exception 'mutated snapshot';end if;
  perform public.withdraw_original_recipe(rid,2);
  -- URLから写真へ置き換える保存は、同じトランザクションで新たな確認を記録する。
  rid:=(select id from rights_ids where name='url');e:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_with_rights(rid,gen_random_uuid(),e->>'revision',(jsonb_strip_nulls(e->'fields')-array['sourceUrl','sourceServingsText','importConfirmed'])||'{"importMethod":"photo"}','community',1,true);
  if public.household_recipe_sharing(rid)->>'visibility'<>'community' then raise exception 'confirmed changed origin blocked';end if;
  if public.household_recipe_editor(rid)->'fields'->>'importMethod'<>'photo' then raise exception 'new provenance lost';end if;
  insert into rights_ids select 'url-second',public_recipe_id from public.recipe_publications where source_recipe_id=rid;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000082',false);
do $$ begin
  if (select meta->>'steps_text' from public.recipes where id=(select id from rights_ids where name='photo-first')) is distinct from '加熱する' then raise exception 'saved history missing';end if;
  if exists(select 1 from public.recipes where id=(select id from rights_ids where name='photo-second')) then raise exception 'withdrawn discovery';end if;
end $$;
reset role;
do $$ begin
  if exists(select 1 from public.recipe_content_holds where recipe_id in(select id from rights_ids where name='url-first')) then raise exception 'audited history held by origin change';end if;
  if (select origin->'metadata'->>'import_method' from kondate_private.recipe_publication_rights where public_recipe_id=(select id from rights_ids where name='url-first'))<>'kikkoman-structured-v1' then raise exception 'old origin overwritten';end if;
  if (select origin->'metadata'->>'import_method' from kondate_private.recipe_publication_rights where public_recipe_id=(select id from rights_ids where name='url-second'))<>'photo' then raise exception 'new audit missing';end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000081',false);
do $$ declare rid uuid:=(select id from rights_ids where name='url');e jsonb;begin
  e:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_editor(rid,gen_random_uuid(),e->>'revision',(jsonb_strip_nulls(e->'fields')-'importMethod')||'{"sourceUrl":"https://www.kikkoman.co.jp/homecook/search/recipe/00002478/","sourceServingsText":"2人分","importConfirmed":"yes"}');
  if public.household_recipe_sharing(rid)->>'visibility'<>'household' then raise exception 'unconfirmed changed origin stays public';end if;
end $$;
reset role;
-- 管理者の許可待ち・不可は、利用者の権利確認で上書きできない。
insert into public.recipe_source_permissions(recipe_id,status) select id,'requested' from rights_ids where name='url';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000081',false);
do $$ declare rid uuid:=(select id from rights_ids where name='url');s jsonb;begin
  s:=public.household_recipe_sharing(rid);
  if s->>'canPublish'<>'false' or s->>'reason'<>'publication_held' then raise exception 'pending publish allowed';end if;
  begin perform public.publish_recipe_with_rights(rid,s->>'revision',(s->>'version')::int,true);raise exception 'pending overridden';exception when raise_exception then if sqlerrm<>'publication_held' then raise;end if;end;
end $$;
reset role;
update public.recipe_source_permissions set status='denied' where recipe_id=(select id from rights_ids where name='url');
insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
select id,household_id,name,'manual-review' from public.recipes where id=(select id from rights_ids where name='photo');
set role authenticated;
do $$ declare rid uuid;s jsonb;begin
  for rid in select id from rights_ids where name in('photo','url') loop
    s:=public.household_recipe_sharing(rid);
    begin perform public.publish_recipe_with_rights(rid,s->>'revision',(s->>'version')::int,true);raise exception 'hold overridden';exception when raise_exception then if sqlerrm<>'publication_held' then raise;end if;end;
  end loop;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000082',false);
do $$ begin
  if exists(select 1 from public.recipes where id in(select id from rights_ids where name like '%-first' or name like '%-second')) then raise exception 'staff held version readable';end if;
end $$;
reset role;
rollback;
select 'PASS: 写真・URLの明示権利確認・未確認時の全体取消・監査記録・来歴保持・世代更新・家族分離・公開停止・管理者保留' as result;
