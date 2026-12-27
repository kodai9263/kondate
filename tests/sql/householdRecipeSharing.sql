\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
('10000000-0000-4000-8000-000000000071','sharing-a@example.test'),
('10000000-0000-4000-8000-000000000072','sharing-b@example.test'),
('10000000-0000-4000-8000-000000000073','sharing-c@example.test');
update public.household_subscriptions set plan_id='family_monthly',status='active',current_period_end=now()+interval '2 days';
create temp table sharing_ids(name text primary key,id uuid);
grant all on sharing_ids to authenticated;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000071',false);
do $$
declare rid uuid:='20000000-0000-4000-8000-000000000071'; f jsonb:='{"name":"共有テストカレー","side":"サラダ","servings":4,"cookMinutes":30,"proteinSource":"meat","ingredients":"玉ねぎ 1個","morning":"切る","steps":"煮る"}'; e jsonb; pub uuid; req uuid:='30000000-0000-4000-8000-000000000071';
begin
  perform public.save_household_recipe_with_sharing(rid,req,null,f,'household',0,false);
  if exists(select 1 from public.recipe_publications where source_recipe_id=rid) then raise exception 'default published'; end if;
  if public.household_recipe_sharing(rid)->>'visibility'<>'household' then raise exception 'default state'; end if;
  e:=public.household_recipe_editor(rid);
  begin
    perform public.save_household_recipe_with_sharing(rid,gen_random_uuid(),e->>'revision',f || '{"name":"未確認の変更"}', 'community',0,false);
    raise exception 'unconfirmed publish accepted';
  exception when raise_exception then if sqlerrm<>'publication_confirmation_required' then raise; end if; end;
  if public.household_recipe_editor(rid)->'fields'->>'name'<>'共有テストカレー' then raise exception 'atomic rollback failed'; end if;
  req:=gen_random_uuid();
  perform public.save_household_recipe_with_sharing(rid,req,e->>'revision',f,'community',0,true);
  perform public.save_household_recipe_with_sharing(rid,req,e->>'revision',f,'community',0,true);
  if (select count(*) from public.recipe_publication_versions where source_recipe_id=rid)<>1 then raise exception 'retry duplicated'; end if;
  begin perform public.save_household_recipe_with_sharing(rid,req,e->>'revision',f || '{"name":"改ざん"}','community',0,true);raise exception 'changed retry accepted';exception when raise_exception then if sqlerrm<>'recipe_changed' then raise;end if;end;
  select public_recipe_id into pub from public.recipe_publications where source_recipe_id=rid;
  insert into sharing_ids values('first',pub);
  if (select household_id from public.recipes where id=rid) is null then raise exception 'original converted';end if;
  if (select meta->>'side' from public.recipes where id=pub)<>'サラダ' then raise exception 'side missing';end if;
  if (select meta from public.recipes where id=pub) ?| array['editor_request_id','published_by','source_recipe_id'] then raise exception 'private metadata leaked';end if;
  if public.household_recipe_editor_with_sharing(rid)->'sharing'->>'visibility'<>'community' then raise exception 'editor state missing';end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000072',false);
do $$ declare rid uuid:='20000000-0000-4000-8000-000000000071'; begin
  if exists(select 1 from public.recipes where id=rid) then raise exception 'other family sees original';end if;
  if not exists(select 1 from public.recipes where id=(select id from sharing_ids where name='first')) then raise exception 'public missing';end if;
  if exists(select 1 from public.recipe_publications) or exists(select 1 from public.recipe_publication_versions) then raise exception 'mapping leaked';end if;
  begin perform public.household_recipe_sharing(rid);raise exception 'other status accepted';exception when raise_exception then if sqlerrm<>'recipe_not_found' then raise;end if;end;
  begin perform public.withdraw_original_recipe(rid,1);raise exception 'other withdraw accepted';exception when raise_exception then if sqlerrm<>'publication_not_found' then raise;end if;end;
  begin perform public.publish_original_recipe(rid,'x',1,true);raise exception 'other publish accepted';exception when raise_exception then if sqlerrm<>'publication_not_found' then raise;end if;end;
end $$;
reset role;
insert into public.plan_entries(household_id,date,meal_type,recipe_id,servings)
select household_id,'2026-12-27','dinner',(select id from sharing_ids where name='first'),4 from public.profiles where id='10000000-0000-4000-8000-000000000072';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000071',false);
do $$ declare rid uuid:='20000000-0000-4000-8000-000000000071'; e jsonb; pub uuid; begin
  e:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_editor(rid,gen_random_uuid(),e->>'revision',jsonb_strip_nulls(e->'fields') || '{"steps":"家族だけの新しい手順"}');
  if (select meta->>'steps_text' from public.recipes where id=(select id from sharing_ids where name='first'))<>'煮る' then raise exception 'legacy auto updated';end if;
  if public.household_recipe_sharing(rid)->>'visibility'<>'community' then raise exception 'legacy changed state';end if;
  e:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_with_sharing(rid,gen_random_uuid(),e->>'revision',jsonb_strip_nulls(e->'fields'),'community',1,true);
  select public_recipe_id into pub from public.recipe_publications where source_recipe_id=rid;
  if pub=(select id from sharing_ids where name='first') then raise exception 'snapshot overwritten';end if;
  insert into sharing_ids values('second',pub);
  if (select count(*) from public.recipe_publication_versions where source_recipe_id=rid)<>2 then raise exception 'version missing';end if;
  begin perform public.withdraw_original_recipe(rid,1);raise exception 'stale accepted';exception when raise_exception then if sqlerrm<>'publication_changed' then raise;end if;end;
  perform public.withdraw_original_recipe(rid,2);
  if public.household_recipe_sharing(rid)->>'visibility'<>'household' then raise exception 'withdraw failed';end if;
  if not exists(select 1 from public.recipes where id=rid) then raise exception 'original lost';end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000072',false);
do $$ begin
  if (select meta->>'steps_text' from public.recipes where id=(select id from sharing_ids where name='first')) is distinct from '煮る' then raise exception 'saved snapshot lost/changed';end if;
  if exists(select 1 from public.recipes where id=(select id from sharing_ids where name='second')) then raise exception 'unsaved withdrawn visible';end if;
  if (select count(*) from public.recipe_steps where recipe_id=(select id from sharing_ids where name='first'))<>3 then raise exception 'saved steps lost';end if;
end $$;
reset role;
do $$ begin
  begin insert into public.plan_entries(household_id,date,meal_type,recipe_id,servings)
    select household_id,'2026-12-28','dinner',(select id from sharing_ids where name='first'),4 from public.profiles where id='10000000-0000-4000-8000-000000000073';
    raise exception 'new withdrawn reference accepted';
  exception when raise_exception then if sqlerrm<>'publication_unavailable' then raise;end if;end;
end $$;
set role anon;
do $$ begin
  if exists(select 1 from public.recipes where name='共有テストカレー') then raise exception 'withdrawn anon leak';end if;
  if exists(select 1 from public.recipe_steps where text='家族だけの新しい手順') then raise exception 'withdrawn child leak';end if;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000071',false);
do $$ declare rid uuid:='20000000-0000-4000-8000-000000000071'; e jsonb; begin
  e:=public.household_recipe_editor(rid);
  perform public.save_household_recipe_with_sharing(rid,gen_random_uuid(),e->>'revision',jsonb_strip_nulls(e->'fields'),'community',3,true);
  update public.recipes set archived_at=now() where id=rid;
  if public.household_recipe_sharing(rid)->>'visibility'<>'household' then raise exception 'archive left public';end if;
end $$;
reset role;
-- 公開停止した元レシピの削除でも、既存の公開版の参照先は保持する。
delete from public.recipes where id='20000000-0000-4000-8000-000000000071';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000072',false);
do $$ begin
  if (select meta->>'steps_text' from public.recipes where id=(select id from sharing_ids where name='first')) is distinct from '煮る' then raise exception 'deleted source broke saved snapshot';end if;
end $$;
reset role;
rollback;
select 'PASS: 初期非公開・一般利用者の公開・原本分離・再送・競合・家族分離・旧クライアント・世代保持・公開停止・削除連動' as result;
