-- 取り込み来歴は保持し、公開する権利の明示確認を公開版ごとに記録する。
create table kondate_private.recipe_publication_rights (
  public_recipe_id uuid primary key references public.recipes(id) on delete cascade,
  source_recipe_id uuid references public.recipes(id) on delete set null,
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz not null default now(),
  confirmation_version text not null default 'recipe-publication-rights-v1',
  content_revision text not null,
  origin jsonb not null
);
alter table kondate_private.recipe_publication_rights enable row level security;
revoke all on kondate_private.recipe_publication_rights from public,anon,authenticated;
create index recipe_publication_rights_source_idx on kondate_private.recipe_publication_rights(source_recipe_id);

-- 公開する本文とは別に、確認時点の取り込み元を保存する。元画像は保存しない。
create function kondate_private.publication_origin(target_id uuid) returns jsonb
language sql volatile security definer set search_path='' as $$
  select jsonb_build_object(
    'metadata',coalesce((select jsonb_object_agg(e.key,e.value) from public.recipes r,
      lateral jsonb_each(case when jsonb_typeof(r.meta)='object' then r.meta else '{}'::jsonb end) e
      where r.id=target_id and e.key in ('source_url','source_name','source_servings_text','import_method','import_visibility','nutrition_catalog_id','source_recipe_id','step_customization','community_key','author_name','channel_name')),'{}'::jsonb),
    'source',(select jsonb_build_object('url',source_url,'provider',provider_name,'author',author_name) from public.recipe_sources where recipe_id=target_id),
    'originRecorded',exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=target_id));
$$;
revoke all on function kondate_private.publication_origin(uuid) from public,anon,authenticated;

-- 権利確認付きの公開版も、同名の標準料理や過去の版と併存できる。
drop index public.recipes_official_name_idx;
create unique index recipes_official_name_idx on public.recipes(name)
where household_id is null and coalesce(meta->>'owner_original','false')<>'true'
  and coalesce(meta->>'household_publication','false')<>'true';

create function kondate_private.recipe_publication_rights_preview(target_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.recipes; steps jsonb; payload jsonb;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
    then raise exception 'publication_forbidden' using errcode='42501'; end if;
  select * into r from public.recipes where id=target_id;
  if r.id is null or r.household_id is null or r.household_id is distinct from public.current_household_id()
    then raise exception 'publication_not_found'; end if;
  if exists(select 1 from public.recipe_content_holds where recipe_id=r.id) or exists(select 1 from public.recipe_source_permissions where recipe_id=r.id and status<>'approved') then raise exception 'publication_held'; end if;
  if r.archived_at is not null or r.category='breakfast'
    or coalesce(r.meta->>'step_customization','false')='true'
    or nullif(r.meta->>'nutrition_catalog_id','') is not null
    or nullif(r.meta->>'source_recipe_id','') is not null
    or coalesce(r.meta->>'visibility','household') not in ('household','private')
    then raise exception 'publication_not_eligible'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('phase',phase,'position',position,'text',text) order by phase,position),'[]')
    into steps from public.recipe_steps where recipe_id=r.id;
  if length(trim(r.name)) not between 1 and 80 or r.servings_base not between 1 and 20 or r.cook_minutes not between 1 and 240
    or not exists(select 1 from jsonb_array_elements(steps) s where s->>'phase'='seasoning' and length(trim(s->>'text'))>0)
    or not exists(select 1 from jsonb_array_elements(steps) s where s->>'phase'='evening' and length(trim(s->>'text'))>0)
    or jsonb_array_length(steps)>600
    or (select count(*) from jsonb_array_elements(steps) s where s->>'phase'='seasoning')>200
    or (select count(*) from jsonb_array_elements(steps) s where s->>'phase' in ('morning','evening'))>200
    or exists(select 1 from jsonb_array_elements(steps) s where length(s->>'text')>4000)
    or exists(select 1 from jsonb_array_elements(steps) s where s->>'phase'='morning' and length(s->>'text')>3995)
    then raise exception 'publication_incomplete'; end if;
  payload := jsonb_build_object('name',r.name,'category',r.category,'servings',r.servings_base,
    'side',coalesce(r.meta->>'side',''),'minutes',r.cook_minutes,'proteinSource',r.protein_source,'scalable',r.meta->>'recipe_detail_version'='2','steps',steps);
  return jsonb_build_object('content',payload,'origin',kondate_private.publication_origin(target_id),
    'revision',md5(jsonb_build_object('content',payload,'origin',kondate_private.publication_origin(target_id))::text));
end $$;

revoke all on function kondate_private.recipe_publication_rights_preview(uuid) from public,anon,authenticated;

create function public.publish_recipe_with_rights(target_id uuid, expected_revision text, expected_version integer, rights_confirmed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare preview jsonb; content jsonb; p public.recipe_publications; published_id uuid; household uuid:=public.current_household_id();
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then raise exception 'publication_forbidden' using errcode='42501'; end if;
  if not coalesce(public.can_use_breakfast_settings(),false) then raise exception 'family_access_required'; end if;
  if rights_confirmed is distinct from true then raise exception 'publication_rights_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_id::text,0));
  perform 1 from public.recipes where id=target_id for update;
  preview:=kondate_private.recipe_publication_rights_preview(target_id);
  if expected_revision is distinct from preview->>'revision' then raise exception 'publication_changed'; end if;
  select * into p from public.recipe_publications where source_recipe_id=target_id for update;
  if expected_version is distinct from coalesce(p.version,0) then raise exception 'publication_changed'; end if;
  if exists(select 1 from public.recipe_content_holds where recipe_id=p.public_recipe_id and review_key not in ('owner-publication-withdrawn','publication-origin-review')) then raise exception 'publication_held'; end if;
  if exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=p.public_recipe_id) then raise exception 'publication_not_original'; end if;
  if p.state='published' and p.source_revision=preview->>'revision' then return p.public_recipe_id; end if;
  content:=preview->'content'; published_id:=gen_random_uuid();
  update public.recipes set archived_at=now() where id=p.public_recipe_id;
  insert into public.recipes(id,household_id,name,category,servings_base,cook_minutes,protein_source,meta)
  values(published_id,null,content->>'name',content->>'category',(content->>'servings')::int,(content->>'minutes')::int,content->>'proteinSource',
    jsonb_build_object('visibility','community','household_publication',true,'total_minutes',(content->>'minutes')::int,'side',content->>'side',
      'ingredients_text',(select string_agg(s->>'text',E'\n' order by (s->>'position')::int) from jsonb_array_elements(content->'steps') s where s->>'phase'='seasoning'),
      'steps_text',(select string_agg(s->>'text',E'\n' order by (s->>'position')::int) from jsonb_array_elements(content->'steps') s where s->>'phase'='evening')));
  insert into public.recipe_steps(recipe_id,phase,position,text)
    select published_id,s->>'phase',(s->>'position')::int,s->>'text' from jsonb_array_elements(content->'steps') s;
  insert into public.recipe_publication_versions(public_recipe_id,source_recipe_id,household_id) values(published_id,target_id,household);
  insert into kondate_private.recipe_publication_rights(public_recipe_id,source_recipe_id,confirmed_by,content_revision,origin)
    values(published_id,target_id,auth.uid(),preview->>'revision',preview->'origin');
  insert into public.recipe_publications(source_recipe_id,public_recipe_id,owner_id,state,source_revision)
    values(target_id,published_id,auth.uid(),'published',preview->>'revision')
    on conflict(source_recipe_id) do update set public_recipe_id=excluded.public_recipe_id,state='published',version=recipe_publications.version+1,
      source_revision=excluded.source_revision,updated_at=now();
  return published_id;
end $$;

revoke all on function public.publish_recipe_with_rights(uuid,text,integer,boolean) from public,anon;
grant execute on function public.publish_recipe_with_rights(uuid,text,integer,boolean) to authenticated;

create or replace function public.household_recipe_sharing(target_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p public.recipe_publications; preview jsonb; reason text; allowed boolean:=true;
begin
  if auth.uid() is null then raise exception 'unauthenticated'; end if;
  if not exists(select 1 from public.recipes where id=target_id and household_id=public.current_household_id()) then raise exception 'recipe_not_found'; end if;
  select * into p from public.recipe_publications where source_recipe_id=target_id;
  begin preview:=kondate_private.recipe_publication_rights_preview(target_id);
  exception when raise_exception or insufficient_privilege then allowed:=false; reason:=sqlerrm;
  end;
  if exists(select 1 from public.recipe_content_holds where recipe_id=p.public_recipe_id and review_key not in ('owner-publication-withdrawn','publication-origin-review')) then allowed:=false;reason:='publication_held'; end if;
  if exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=p.public_recipe_id) then allowed:=false;reason:='publication_not_original'; end if;
  return jsonb_build_object('visibility',case when p.state='published' then 'community' else 'household' end,
    'version',coalesce(p.version,0),'canPublish',allowed,'reason',reason,'revision',preview->>'revision');
end $$;
revoke all on function public.household_recipe_sharing(uuid) from public,anon;
grant execute on function public.household_recipe_sharing(uuid) to authenticated;

create function public.save_household_recipe_with_rights(target_id uuid, request_id uuid, expected_revision text, fields jsonb,
  visibility text, expected_publication_version integer, rights_confirmed boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare receipt kondate_private.recipe_sharing_receipts; payload jsonb; preview jsonb; current_version integer;
begin
  if auth.uid() is null then raise exception 'unauthenticated'; end if;
  if visibility is null or visibility not in ('household','community') or expected_publication_version is null or expected_publication_version<0 then raise exception 'invalid_recipe'; end if;
  if exists(select 1 from public.recipes where id=target_id and household_id is distinct from public.current_household_id()) then raise exception 'recipe_not_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_id::text,0));
  payload:=jsonb_build_object('revision',expected_revision,'fields',fields,'visibility',visibility,'version',expected_publication_version,'rightsConfirmed',rights_confirmed);
  select * into receipt from kondate_private.recipe_sharing_receipts r where r.request_id=save_household_recipe_with_rights.request_id;
  if found then
    if receipt.actor_id<>auth.uid() or receipt.recipe_id<>target_id or receipt.payload<>payload then raise exception 'recipe_changed'; end if;
    return target_id;
  end if;
  select version into current_version from public.recipe_publications where source_recipe_id=target_id;
  if coalesce(current_version,0)<>expected_publication_version then raise exception 'publication_changed'; end if;
  perform public.save_household_recipe_editor(target_id,request_id,expected_revision,fields);
  if visibility='community' then
    preview:=kondate_private.recipe_publication_rights_preview(target_id);
    select version into current_version from public.recipe_publications where source_recipe_id=target_id;
    perform public.publish_recipe_with_rights(target_id,preview->>'revision',coalesce(current_version,0),rights_confirmed);
  elsif current_version is not null then
    select version into current_version from public.recipe_publications where source_recipe_id=target_id;
    perform kondate_private.withdraw_original_recipe(target_id,current_version);
  end if;
  insert into kondate_private.recipe_sharing_receipts values(request_id,target_id,auth.uid(),payload);
  return target_id;
end $$;
revoke all on function public.save_household_recipe_with_rights(uuid,uuid,text,jsonb,text,integer,boolean) from public,anon;
grant execute on function public.save_household_recipe_with_rights(uuid,uuid,text,jsonb,text,integer,boolean) to authenticated;

-- 同じ取り込み元の通常編集は公開状態を変えない。取り込み元が変わったら再確認まで新規公開を止める。
create or replace function kondate_private.remember_recipe_origin() returns trigger
language plpgsql security definer set search_path='' as $$
declare blocked_id uuid; publication public.recipe_publications; approved_origin jsonb;
begin
  if tg_table_name='recipes' then
    if kondate_private.has_recipe_origin(new.meta) or exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=new.id) then blocked_id:=new.id; end if;
  elsif length(trim(new.source_url || new.provider_name || new.author_name))>0 or exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=new.recipe_id) then blocked_id:=new.recipe_id;
  end if;
  if blocked_id is null then return new; end if;
  perform 1 from public.recipes where id=blocked_id for update;
  insert into kondate_private.recipe_publication_blocks values(blocked_id) on conflict do nothing;
  for publication in select * from public.recipe_publications where source_recipe_id=blocked_id or public_recipe_id=blocked_id for update loop
    select origin into approved_origin from kondate_private.recipe_publication_rights where public_recipe_id=publication.public_recipe_id;
    if blocked_id=publication.source_recipe_id and approved_origin=kondate_private.publication_origin(blocked_id) then continue; end if;
    update public.recipes set archived_at=coalesce(archived_at,now()) where id=publication.public_recipe_id;
    if approved_origin is null or blocked_id=publication.public_recipe_id then
      insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
      select id,null,name,'owner-publication-withdrawn' from public.recipes where id=publication.public_recipe_id on conflict do nothing;
    end if;
    update public.recipe_publications set state='withdrawn',version=version+1,updated_at=now()
      where source_recipe_id=publication.source_recipe_id and state='published';
  end loop;
  return new;
end $$;

-- 過去に権利確認した版は、原本の取り込み元の変更だけでは保留しない。管理者の保留は全版に適用する。
create or replace function kondate_private.hold_publication_versions() returns trigger
language plpgsql security definer set search_path='' as $$
declare source_id uuid; explicit_hold boolean:=tg_table_name='recipe_content_holds';
begin
  source_id:=case when tg_table_name='recipes' then (to_jsonb(new)->>'id')::uuid else (to_jsonb(new)->>'recipe_id')::uuid end;
  if not explicit_hold and not exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=source_id) then return new; end if;
  insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
    select r.id,null,r.name,case when explicit_hold then 'publication-parent-review' else 'publication-origin-review' end
    from public.recipe_publication_versions v join public.recipes r on r.id=v.public_recipe_id
    where v.source_recipe_id=source_id and (explicit_hold or not exists(select 1 from kondate_private.recipe_publication_rights a where a.public_recipe_id=v.public_recipe_id))
    on conflict do nothing;
  return new;
end $$;

-- 管理者が掲載不可・確認待ちとして登録した状態は、利用者の確認だけで解除しない。
create function kondate_private.review_publication_permission() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='approved' then return new; end if;
  perform 1 from public.recipes where id=new.recipe_id for update;
  insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
    select r.id,null,r.name,'publication-permission-review' from public.recipe_publication_versions v join public.recipes r on r.id=v.public_recipe_id
    where v.source_recipe_id=new.recipe_id or v.public_recipe_id=new.recipe_id on conflict do nothing;
  update public.recipes set archived_at=now() where id in(select public_recipe_id from public.recipe_publications where source_recipe_id=new.recipe_id);
  update public.recipe_publications set state='withdrawn',version=version+1,updated_at=now() where source_recipe_id=new.recipe_id and state='published';
  return new;
end $$;
revoke all on function kondate_private.review_publication_permission() from public,anon,authenticated;
create trigger review_publication_permission after insert or update on public.recipe_source_permissions
for each row execute function kondate_private.review_publication_permission();
