-- 家庭の原本を保持し、明示的に確認した公開版を世代ごとに保存する。
create table public.recipe_publication_versions (
  public_recipe_id uuid primary key references public.recipes(id),
  source_recipe_id uuid references public.recipes(id) on delete set null,
  household_id uuid references public.households(id) on delete set null,
  created_at timestamptz not null default now()
);
create index recipe_publication_versions_source_idx on public.recipe_publication_versions(source_recipe_id);
create index recipe_publication_versions_household_idx on public.recipe_publication_versions(household_id);
alter table public.recipe_publication_versions enable row level security;
revoke all on public.recipe_publication_versions from public, anon, authenticated;
grant select on public.recipe_publication_versions to authenticated;
create policy "family reads own publication versions" on public.recipe_publication_versions for select to authenticated
using (household_id=(select public.current_household_id()));
insert into public.recipe_publication_versions(public_recipe_id,source_recipe_id,household_id)
select p.public_recipe_id,p.source_recipe_id,r.household_id from public.recipe_publications p join public.recipes r on r.id=p.source_recipe_id;

drop policy "owner reads publication history" on public.recipe_publications;
create policy "family reads publication state" on public.recipe_publications for select to authenticated
using (exists(select 1 from public.recipes r where r.id=source_recipe_id and r.household_id=(select public.current_household_id())));

-- 同じ料理名の家庭があっても公開でき、旧版を別IDで保持できる。
drop index public.recipes_official_name_idx;
create unique index recipes_official_name_idx on public.recipes(name)
where household_id is null and coalesce(meta->>'owner_original','false') <> 'true';

create table kondate_private.recipe_sharing_receipts (
  request_id uuid primary key, recipe_id uuid not null references public.recipes(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade, payload jsonb not null
);
alter table kondate_private.recipe_sharing_receipts enable row level security;
revoke all on kondate_private.recipe_sharing_receipts from public, anon, authenticated;

create index plan_entries_household_recipe_idx on public.plan_entries(household_id,recipe_id);

-- 公開停止した版は、新規閲覧には返さず、既存の献立を持つ家庭にだけ残す。
create function kondate_private.can_read_publication(target_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select not exists(select 1 from public.recipe_publication_versions v where v.public_recipe_id=target_id)
    or exists(select 1 from public.recipes r where r.id=target_id and r.archived_at is null)
    or exists(select 1 from public.plan_entries e where e.recipe_id=target_id and e.household_id=(select public.current_household_id()));
$$;
revoke all on function kondate_private.can_read_publication(uuid) from public;
grant execute on function kondate_private.can_read_publication(uuid) to anon,authenticated;
create policy "publication history limited to saved meals" on public.recipes as restrictive for select to anon,authenticated
using (kondate_private.can_read_publication(id));

create or replace function kondate_private.recipe_publication_preview(target_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.recipes; steps jsonb; payload jsonb;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
    then raise exception 'publication_forbidden' using errcode='42501'; end if;
  select * into r from public.recipes where id=target_id;
  if r.id is null or r.household_id is null or r.household_id is distinct from public.current_household_id()
    then raise exception 'publication_not_found'; end if;
  if r.archived_at is not null or r.category='breakfast'
    or exists(select 1 from public.recipe_content_holds where recipe_id=r.id)
    or exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=r.id)
    or kondate_private.has_recipe_origin(r.meta)
    or coalesce(r.meta->>'visibility','household') not in ('household','private')
    then raise exception 'publication_not_original'; end if;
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
  return jsonb_build_object('content',payload,'revision',md5(payload::text));
end $$;

create or replace function kondate_private.publish_original_recipe(target_id uuid, expected_revision text, expected_version integer, original_confirmed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare preview jsonb; content jsonb; p public.recipe_publications; published_id uuid; household uuid:=public.current_household_id();
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then raise exception 'publication_forbidden' using errcode='42501'; end if;
  if not coalesce(public.can_use_breakfast_settings(),false) then raise exception 'family_access_required'; end if;
  if original_confirmed is distinct from true then raise exception 'publication_confirmation_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_id::text,0));
  perform 1 from public.recipes where id=target_id for update;
  preview:=kondate_private.recipe_publication_preview(target_id);
  if expected_revision is distinct from preview->>'revision' then raise exception 'publication_changed'; end if;
  select * into p from public.recipe_publications where source_recipe_id=target_id for update;
  if expected_version is distinct from coalesce(p.version,0) then raise exception 'publication_changed'; end if;
  if exists(select 1 from public.recipe_content_holds where recipe_id=p.public_recipe_id and review_key<>'owner-publication-withdrawn') then raise exception 'publication_held'; end if;
  if exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=p.public_recipe_id) then raise exception 'publication_not_original'; end if;
  if p.state='published' and p.source_revision=preview->>'revision' then return p.public_recipe_id; end if;
  content:=preview->'content'; published_id:=gen_random_uuid();
  update public.recipes set archived_at=now() where id=p.public_recipe_id;
  insert into public.recipes(id,household_id,name,category,servings_base,cook_minutes,protein_source,meta)
  values(published_id,null,content->>'name',content->>'category',(content->>'servings')::int,(content->>'minutes')::int,content->>'proteinSource',
    jsonb_build_object('visibility','community','owner_original',true,'total_minutes',(content->>'minutes')::int,'side',content->>'side',
      'ingredients_text',(select string_agg(s->>'text',E'\n' order by (s->>'position')::int) from jsonb_array_elements(content->'steps') s where s->>'phase'='seasoning'),
      'steps_text',(select string_agg(s->>'text',E'\n' order by (s->>'position')::int) from jsonb_array_elements(content->'steps') s where s->>'phase'='evening')));
  insert into public.recipe_steps(recipe_id,phase,position,text)
    select published_id,s->>'phase',(s->>'position')::int,s->>'text' from jsonb_array_elements(content->'steps') s;
  insert into public.recipe_publication_versions(public_recipe_id,source_recipe_id,household_id) values(published_id,target_id,household);
  insert into public.recipe_publications(source_recipe_id,public_recipe_id,owner_id,state,source_revision)
    values(target_id,published_id,auth.uid(),'published',preview->>'revision')
    on conflict(source_recipe_id) do update set public_recipe_id=excluded.public_recipe_id,state='published',version=recipe_publications.version+1,
      source_revision=excluded.source_revision,updated_at=now();
  return published_id;
end $$;

create or replace function kondate_private.withdraw_original_recipe(target_id uuid, expected_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare p public.recipe_publications;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then raise exception 'publication_forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_id::text,0));
  perform 1 from public.recipes where id=target_id and household_id=public.current_household_id() for update;
  if not found then raise exception 'publication_not_found'; end if;
  select * into p from public.recipe_publications where source_recipe_id=target_id for update;
  if expected_version is distinct from coalesce(p.version,0) then raise exception 'publication_changed'; end if;
  if p.state='published' then
    update public.recipes set archived_at=now() where id=p.public_recipe_id;
    update public.recipe_publications set state='withdrawn',version=version+1,updated_at=now() where source_recipe_id=target_id;
  end if;
end $$;

create function public.household_recipe_sharing(target_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p public.recipe_publications; preview jsonb; reason text; allowed boolean:=true;
begin
  if auth.uid() is null then raise exception 'unauthenticated'; end if;
  if not exists(select 1 from public.recipes where id=target_id and household_id=public.current_household_id()) then raise exception 'recipe_not_found'; end if;
  select * into p from public.recipe_publications where source_recipe_id=target_id;
  begin preview:=kondate_private.recipe_publication_preview(target_id);
  exception when raise_exception or insufficient_privilege then allowed:=false; reason:=sqlerrm;
  end;
  if exists(select 1 from public.recipe_content_holds where recipe_id=p.public_recipe_id and review_key<>'owner-publication-withdrawn') then allowed:=false;reason:='publication_held'; end if;
  if exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=p.public_recipe_id) then allowed:=false;reason:='publication_not_original'; end if;
  return jsonb_build_object('visibility',case when p.state='published' then 'community' else 'household' end,
    'version',coalesce(p.version,0),'canPublish',allowed,'reason',reason,'revision',preview->>'revision');
end $$;
revoke all on function public.household_recipe_sharing(uuid) from public,anon;
grant execute on function public.household_recipe_sharing(uuid) to authenticated;

create function public.household_recipe_editor_with_sharing(target_id uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select public.household_recipe_editor(target_id) || jsonb_build_object('sharing',public.household_recipe_sharing(target_id));
$$;
revoke all on function public.household_recipe_editor_with_sharing(uuid) from public,anon;
grant execute on function public.household_recipe_editor_with_sharing(uuid) to authenticated;

create function public.save_household_recipe_with_sharing(target_id uuid, request_id uuid, expected_revision text, fields jsonb,
  visibility text, expected_publication_version integer, original_confirmed boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare receipt kondate_private.recipe_sharing_receipts; payload jsonb; preview jsonb; current_version integer;
begin
  if auth.uid() is null then raise exception 'unauthenticated'; end if;
  if visibility is null or visibility not in ('household','community') or expected_publication_version is null or expected_publication_version<0 then raise exception 'invalid_recipe'; end if;
  if exists(select 1 from public.recipes where id=target_id and household_id is distinct from public.current_household_id()) then raise exception 'recipe_not_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_id::text,0));
  payload:=jsonb_build_object('revision',expected_revision,'fields',fields,'visibility',visibility,'version',expected_publication_version,'confirmed',original_confirmed);
  select * into receipt from kondate_private.recipe_sharing_receipts r where r.request_id=save_household_recipe_with_sharing.request_id;
  if found then
    if receipt.actor_id<>auth.uid() or receipt.recipe_id<>target_id or receipt.payload<>payload then raise exception 'recipe_changed'; end if;
    return target_id;
  end if;
  select version into current_version from public.recipe_publications where source_recipe_id=target_id;
  if coalesce(current_version,0)<>expected_publication_version then raise exception 'publication_changed'; end if;
  perform public.save_household_recipe_editor(target_id,request_id,expected_revision,fields);
  if visibility='community' then
    preview:=kondate_private.recipe_publication_preview(target_id);
    perform kondate_private.publish_original_recipe(target_id,preview->>'revision',expected_publication_version,original_confirmed);
  elsif current_version is not null then
    select version into current_version from public.recipe_publications where source_recipe_id=target_id;
    perform kondate_private.withdraw_original_recipe(target_id,current_version);
  end if;
  insert into kondate_private.recipe_sharing_receipts values(request_id,target_id,auth.uid(),payload);
  return target_id;
end $$;
revoke all on function public.save_household_recipe_with_sharing(uuid,uuid,text,jsonb,text,integer,boolean) from public,anon;
grant execute on function public.save_household_recipe_with_sharing(uuid,uuid,text,jsonb,text,integer,boolean) to authenticated;

-- 通常の削除・非表示では公開版を停止し、既存献立で参照する内容は残す。
create or replace function kondate_private.withdraw_deleted_publication() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.recipes set archived_at=coalesce(archived_at,now()) where id=old.public_recipe_id or id in (
    select public_recipe_id from public.recipe_publication_versions where source_recipe_id=old.source_recipe_id
  );
  return old;
end $$;
create function kondate_private.archive_household_publication() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.household_id is not null and new.archived_at is not null and old.archived_at is null then
    update public.recipes set archived_at=now() where id in(select public_recipe_id from public.recipe_publications where source_recipe_id=new.id);
    update public.recipe_publications set state='withdrawn',version=version+1,updated_at=now() where source_recipe_id=new.id and state='published';
  end if;
  return new;
end $$;
revoke all on function kondate_private.archive_household_publication() from public,anon,authenticated;
create trigger archive_household_publication after update of archived_at on public.recipes
for each row execute function kondate_private.archive_household_publication();

-- 公開後の来歴判明や保留は旧版にも適用し、既存の配信制限を維持する。
create function kondate_private.hold_publication_versions() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='recipes' and not exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=(to_jsonb(new)->>'id')::uuid) then return new; end if;
  if tg_table_name='recipe_sources' and not exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=(to_jsonb(new)->>'recipe_id')::uuid) then return new; end if;
  insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
    select r.id,null,r.name,'publication-origin-review' from public.recipe_publication_versions v join public.recipes r on r.id=v.public_recipe_id
    where v.source_recipe_id=case when tg_table_name='recipes' then (to_jsonb(new)->>'id')::uuid else (to_jsonb(new)->>'recipe_id')::uuid end
    on conflict do nothing;
  return new;
end $$;
revoke all on function kondate_private.hold_publication_versions() from public,anon,authenticated;
create trigger zz_hold_publication_versions after update of meta on public.recipes
for each row execute function kondate_private.hold_publication_versions();
create trigger hold_publication_versions after insert on public.recipe_content_holds
for each row execute function kondate_private.hold_publication_versions();

-- 保存済み献立の再保存は許可し、公開停止したIDを後から新しい献立へ追加することは拒否する。
create function kondate_private.check_publication_plan_reference() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.recipe_publication_versions v join public.recipes r on r.id=v.public_recipe_id where r.id=new.recipe_id and r.archived_at is not null)
    and not exists(select 1 from public.plan_entries e where e.household_id=new.household_id and e.date=new.date and e.meal_type=new.meal_type and e.recipe_id=new.recipe_id)
  then raise exception 'publication_unavailable'; end if;
  return new;
end $$;
revoke all on function kondate_private.check_publication_plan_reference() from public,anon,authenticated;
create trigger check_publication_plan_reference before insert or update of recipe_id on public.plan_entries
for each row execute function kondate_private.check_publication_plan_reference();

create trigger zz_hold_recipe_source_versions after insert or update on public.recipe_sources
for each row execute function kondate_private.hold_publication_versions();

-- 来歴の登録と公開を同じ原本行のロックで直列化する。
create or replace function kondate_private.remember_recipe_origin() returns trigger
language plpgsql security definer set search_path = '' as $$
declare blocked_id uuid;
begin
  if tg_table_name = 'recipes' then
    if kondate_private.has_recipe_origin(new.meta) then
      blocked_id := new.id;
    end if;
  elsif length(trim(new.source_url || new.provider_name || new.author_name)) > 0 then
    blocked_id := new.recipe_id;
  end if;
  if blocked_id is not null then
    perform 1 from public.recipes where id=blocked_id for update;
    insert into kondate_private.recipe_publication_blocks values(blocked_id) on conflict do nothing;
    -- 公開後に外部由来と分かったときも、家族用を残して公開を止める。
    update public.recipes set archived_at=now() where id in (
      select public_recipe_id from public.recipe_publications where source_recipe_id=blocked_id or public_recipe_id=blocked_id
    );
    insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
      select r.id,null,r.name,'owner-publication-withdrawn' from public.recipes r join public.recipe_publications p on p.public_recipe_id=r.id
      where p.source_recipe_id=blocked_id or p.public_recipe_id=blocked_id on conflict do nothing;
    update public.recipe_publications set state='withdrawn',version=version+1,updated_at=now()
      where source_recipe_id=blocked_id or public_recipe_id=blocked_id;
  end if;
  return new;
end $$;
