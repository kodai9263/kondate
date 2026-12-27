\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
('10000000-0000-4000-8000-000000000091','publication-owner@example.test'),
('10000000-0000-4000-8000-000000000092','publication-family@example.test'),
('10000000-0000-4000-8000-000000000093','publication-other@example.test');
select set_config('app.allow_household_transfer','on',false);
update public.profiles set household_id=(select household_id from public.profiles where id='10000000-0000-4000-8000-000000000091') where id='10000000-0000-4000-8000-000000000092';
select set_config('app.allow_household_transfer','off',false);
insert into public.recipe_permission_owner(user_id) values ('10000000-0000-4000-8000-000000000091');
insert into public.recipes(id,household_id,name,cook_minutes,servings_base,meta) values
('20000000-0000-4000-8000-000000000091',(select household_id from public.profiles where id='10000000-0000-4000-8000-000000000091'),'公開検証の自作料理',60,4,'{"private_note":"秘密の家族メモ","editor_request_id":"秘密の識別子","ingredients_text":"秘密の古い材料"}'),
('20000000-0000-4000-8000-000000000092',(select household_id from public.profiles where id='10000000-0000-4000-8000-000000000091'),'外部取り込み',20,4,'{"source_url":"https://example.com/recipe"}'),
('20000000-0000-4000-8000-000000000093',(select household_id from public.profiles where id='10000000-0000-4000-8000-000000000093'),'別家庭の料理',20,4,'{}'),
('20000000-0000-4000-8000-000000000094',(select household_id from public.profiles where id='10000000-0000-4000-8000-000000000091'),'原本保留',20,4,'{}');
insert into public.recipe_steps(recipe_id,phase,position,text)
select id,phase,0,body from public.recipes cross join (values('seasoning','自作の材料'),('morning','自作の下準備'),('evening','自作の工程')) s(phase,body)
where id in ('20000000-0000-4000-8000-000000000091','20000000-0000-4000-8000-000000000092','20000000-0000-4000-8000-000000000093','20000000-0000-4000-8000-000000000094');
insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
select id,household_id,name,'original-test-hold' from public.recipes where id='20000000-0000-4000-8000-000000000094';
update public.recipes set meta='{}' where id='20000000-0000-4000-8000-000000000092';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000092',false);
do $$ begin
  perform public.recipe_publication_preview('20000000-0000-4000-8000-000000000091');
  begin perform public.publish_original_recipe('20000000-0000-4000-8000-000000000091','x',0,true); raise exception 'stale family publish accepted'; exception when raise_exception then if sqlerrm not in ('publication_changed','family_access_required') then raise; end if; end;
  begin perform public.withdraw_original_recipe('20000000-0000-4000-8000-000000000091',1); raise exception 'stale family withdraw accepted'; exception when raise_exception then if sqlerrm<>'publication_changed' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000091',false);
do $$ declare snapshot_id uuid; preview jsonb; begin
  foreach snapshot_id in array array['20000000-0000-4000-8000-000000000092'::uuid,'20000000-0000-4000-8000-000000000094'::uuid] loop
    begin perform public.recipe_publication_preview(snapshot_id); raise exception 'external/held accepted'; exception when raise_exception then if sqlerrm <> 'publication_not_original' then raise; end if; end;
  end loop;
  begin perform public.recipe_publication_preview('20000000-0000-4000-8000-000000000093'); raise exception 'other household accepted'; exception when raise_exception then if sqlerrm <> 'publication_not_found' then raise; end if; end;
  preview := public.recipe_publication_preview('20000000-0000-4000-8000-000000000091');
  if preview::text like '%秘密%' then raise exception 'preview contains private fields'; end if;
  begin perform public.publish_original_recipe('20000000-0000-4000-8000-000000000091',preview->>'revision',0,false); raise exception 'confirmation skipped'; exception when raise_exception then if sqlerrm <> 'publication_confirmation_required' then raise; end if; end;
  begin perform public.publish_original_recipe('20000000-0000-4000-8000-000000000091','stale',0,true); raise exception 'stale preview accepted'; exception when raise_exception then if sqlerrm <> 'publication_changed' then raise; end if; end;
  snapshot_id := public.publish_original_recipe('20000000-0000-4000-8000-000000000091',preview->>'revision',0,true);
  if snapshot_id='20000000-0000-4000-8000-000000000091'::uuid then raise exception 'original converted'; end if;
  if (select count(*) from public.recipe_steps s where s.recipe_id=snapshot_id)<>3 then raise exception 'snapshot missing'; end if;
  if (select meta::text from public.recipes where id=snapshot_id) like '%秘密%' then raise exception 'private metadata leaked'; end if;
  if (select meta->>'ingredients_text' from public.recipes where id=snapshot_id) <> '自作の材料' then raise exception 'shopping ingredients missing'; end if;
  if (select meta->>'steps_text' from public.recipes where id=snapshot_id) <> '自作の工程' then raise exception 'confirmed steps missing'; end if;
  begin perform public.publish_original_recipe('20000000-0000-4000-8000-000000000091',preview->>'revision',0,true); raise exception 'duplicate published'; exception when raise_exception then if sqlerrm <> 'publication_changed' then raise; end if; end;
  begin insert into public.recipes(name,household_id) values('直接公開の試行',null); raise exception 'direct shared write accepted'; exception when insufficient_privilege then null; end;
  begin update public.recipe_publications set state='withdrawn'; raise exception 'direct state write accepted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000093',false);
do $$ begin
  if not exists(select 1 from public.recipes where name='公開検証の自作料理' and household_id is null) then raise exception 'public unavailable to others'; end if;
  if exists(select 1 from public.recipes where id='20000000-0000-4000-8000-000000000091') then raise exception 'original leaked'; end if;
  if exists(select 1 from public.recipe_publications) then raise exception 'private mapping leaked'; end if;
end $$;
reset role;
set role anon;
do $$ begin
  if not exists(select 1 from public.recipes where name='公開検証の自作料理') then raise exception 'anon cannot read'; end if;
  if (select count(*) from public.recipe_steps where recipe_id in(select id from public.recipes where name='公開検証の自作料理'))<>3 then raise exception 'anon cannot read steps'; end if;
  begin perform public.recipe_publication_preview('20000000-0000-4000-8000-000000000091'); raise exception 'anon preview accepted'; exception when insufficient_privilege then null; end;
  begin perform public.publish_original_recipe('20000000-0000-4000-8000-000000000091','x',0,true); raise exception 'anon publish accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
update public.recipe_steps set text='まだ公開しない変更' where recipe_id='20000000-0000-4000-8000-000000000091' and phase='evening';
do $$ begin if exists(select 1 from public.recipe_steps where text='まだ公開しない変更' and recipe_id in(select public_recipe_id from public.recipe_publications)) then raise exception 'auto published edit'; end if; end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000091',false);
select public.publish_original_recipe('20000000-0000-4000-8000-000000000091',public.recipe_publication_preview('20000000-0000-4000-8000-000000000091')->>'revision',1,true);
select public.withdraw_original_recipe('20000000-0000-4000-8000-000000000091',2);
do $$ begin
  if not exists(select 1 from public.recipes where id='20000000-0000-4000-8000-000000000091') then raise exception 'original lost'; end if;
  if exists(select 1 from public.recipes where id in(select public_recipe_id from public.recipe_publications)) then raise exception 'withdrawn visible to owner'; end if;
end $$;
reset role;
set role anon;
do $$ begin
  if exists(select 1 from public.recipes where name='公開検証の自作料理') then raise exception 'withdrawn visible anonymously'; end if;
  if exists(select 1 from public.recipe_steps where text='まだ公開しない変更') then raise exception 'withdrawn child leaked'; end if;
end $$;
reset role;
insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key) select r.id,null,r.name,'independent-review' from public.recipes r join public.recipe_publications p on p.public_recipe_id=r.id on conflict(recipe_id) do update set review_key='independent-review';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000091',false);
do $$ begin
  begin perform public.publish_original_recipe('20000000-0000-4000-8000-000000000091',public.recipe_publication_preview('20000000-0000-4000-8000-000000000091')->>'revision',3,true); raise exception 'review cleared'; exception when raise_exception then if sqlerrm <> 'publication_held' then raise; end if; end;
end $$;
reset role;
update public.recipe_content_holds set review_key='owner-publication-withdrawn' where recipe_id in(select public_recipe_id from public.recipe_publications);
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000091',false);
select public.publish_original_recipe('20000000-0000-4000-8000-000000000091',public.recipe_publication_preview('20000000-0000-4000-8000-000000000091')->>'revision',3,true);
reset role;
do $$ begin if (select count(*) from public.recipe_publications)<>1 then raise exception 'duplicate mapping'; end if; end $$;
-- 公開後に出典が登録されたら公開停止。出典を消しても再公開できない。
insert into public.recipes(id,household_id,name,cook_minutes,servings_base)
select '20000000-0000-4000-8000-000000000095',household_id,'後から出典が分かる料理',30,4 from public.recipes where id='20000000-0000-4000-8000-000000000091';
insert into public.recipe_steps(recipe_id,phase,position,text)
select '20000000-0000-4000-8000-000000000095',phase,position,text from public.recipe_steps where recipe_id='20000000-0000-4000-8000-000000000091';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000091',false);
select public.publish_original_recipe('20000000-0000-4000-8000-000000000095',public.recipe_publication_preview('20000000-0000-4000-8000-000000000095')->>'revision',0,true);
insert into public.recipe_sources(recipe_id,source_url) values('20000000-0000-4000-8000-000000000095','https://example.test/recipe');
update public.recipe_sources set source_url='' where recipe_id='20000000-0000-4000-8000-000000000095';
do $$ begin
  if exists(select 1 from public.recipes where household_id is null and name='後から出典が分かる料理') then raise exception 'origin change stayed public'; end if;
  begin perform public.recipe_publication_preview('20000000-0000-4000-8000-000000000095'); raise exception 'erased source allowed'; exception when raise_exception then if sqlerrm <> 'publication_not_original' then raise; end if; end;
end $$;
reset role;
delete from public.recipes where id='20000000-0000-4000-8000-000000000091';
set role anon;
do $$ begin if exists(select 1 from public.recipes where name='公開検証の自作料理') then raise exception 'deleted original still public'; end if; end $$;
reset role;
rollback;
select '家族内の公開管理・外部来歴の保持・匿名閲覧・更新・取消・原本保持・二重公開拒否・別保留保持・削除連動: 成功' as result;
