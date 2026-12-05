-- 選択・確認した自作料理だけを、家族用原本と分けて公開する。
create table public.recipe_publications (
  source_recipe_id uuid primary key references public.recipes(id) on delete cascade,
  public_recipe_id uuid not null unique references public.recipes(id),
  owner_id uuid not null references auth.users(id) on delete cascade,
  state text not null check (state in ('published','withdrawn')),
  version integer not null default 1,
  source_revision text not null,
  updated_at timestamptz not null default now()
);
create index recipe_publications_owner_idx on public.recipe_publications(owner_id);
alter table public.recipe_publications enable row level security;
revoke all on public.recipe_publications from public, anon, authenticated;
grant select on public.recipe_publications to authenticated;
create policy "owner reads publication history" on public.recipe_publications for select to authenticated
using (owner_id = (select auth.uid()) and exists(select 1 from public.recipe_permission_owner where user_id = (select auth.uid())));

-- 出典を後から消しても、取り込み済みの料理を自作として公開できないようにする。
create table kondate_private.recipe_publication_blocks (
  recipe_id uuid primary key references public.recipes(id) on delete cascade
);
alter table kondate_private.recipe_publication_blocks enable row level security;
revoke all on kondate_private.recipe_publication_blocks from public, anon, authenticated;
create function kondate_private.has_recipe_origin(meta jsonb) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select jsonb_typeof(meta) is distinct from 'object' or exists(select 1 from jsonb_each(case when jsonb_typeof(meta)='object' then meta else '{}'::jsonb end) e
    where e.key <> 'owner_original' and e.key ~* '(source|import|origin|catalog|customization|community_key|copied|provider|author)'
      and e.value not in ('null'::jsonb, '""'::jsonb, 'false'::jsonb));
$$;
revoke all on function kondate_private.has_recipe_origin(jsonb) from public, anon, authenticated;
create function kondate_private.remember_recipe_origin() returns trigger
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
revoke all on function kondate_private.remember_recipe_origin() from public, anon, authenticated;
create trigger remember_recipe_origin after insert or update of meta on public.recipes
for each row execute function kondate_private.remember_recipe_origin();
create trigger remember_recipe_source after insert or update on public.recipe_sources
for each row execute function kondate_private.remember_recipe_origin();
insert into kondate_private.recipe_publication_blocks
select id from public.recipes where kondate_private.has_recipe_origin(meta)
union select recipe_id from public.recipe_sources where length(trim(source_url || provider_name || author_name)) > 0;

create function kondate_private.recipe_publication_preview(target_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.recipes; steps jsonb; payload jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.recipe_permission_owner where user_id=auth.uid())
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
    'minutes',r.cook_minutes,'proteinSource',r.protein_source,'scalable',r.meta->>'recipe_detail_version'='2','steps',steps);
  return jsonb_build_object('content',payload,'revision',md5(payload::text));
end $$;
revoke all on function kondate_private.recipe_publication_preview(uuid) from public, anon;
grant execute on function kondate_private.recipe_publication_preview(uuid) to authenticated;
create function public.recipe_publication_preview(target_id uuid) returns jsonb
language sql security invoker set search_path = '' as $$ select kondate_private.recipe_publication_preview(target_id); $$;
revoke all on function public.recipe_publication_preview(uuid) from public, anon;
grant execute on function public.recipe_publication_preview(uuid) to authenticated;

create function kondate_private.publish_original_recipe(target_id uuid, expected_revision text, expected_version integer, original_confirmed boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare preview jsonb; content jsonb; p public.recipe_publications; published_id uuid;
begin
  if auth.uid() is null or not exists(select 1 from public.recipe_permission_owner where user_id=auth.uid())
    then raise exception 'publication_forbidden' using errcode='42501'; end if;
  if original_confirmed is distinct from true then raise exception 'publication_confirmation_required'; end if;
  -- 家族用エディターと同じ親行ロックで、同時更新・二重公開を直列化する。
  perform 1 from public.recipes where id=target_id for update;
  preview := kondate_private.recipe_publication_preview(target_id);
  if expected_revision is null or expected_revision is distinct from preview->>'revision' then raise exception 'publication_changed'; end if;
  select * into p from public.recipe_publications where source_recipe_id=target_id for update;
  if expected_version is distinct from coalesce(p.version,0) then raise exception 'publication_changed'; end if;
  if p.owner_id is not null and p.owner_id <> auth.uid() then raise exception 'publication_forbidden' using errcode='42501'; end if;
  if exists(select 1 from kondate_private.recipe_publication_blocks where recipe_id=p.public_recipe_id)
    then raise exception 'publication_not_original'; end if;
  if exists(select 1 from public.recipe_content_holds where recipe_id=p.public_recipe_id and review_key<>'owner-publication-withdrawn')
    then raise exception 'publication_held'; end if;
  content := preview->'content';
  published_id := coalesce(p.public_recipe_id,gen_random_uuid());
  delete from public.recipe_content_holds where recipe_id=published_id and review_key='owner-publication-withdrawn';
  insert into public.recipes(id,household_id,name,category,servings_base,cook_minutes,protein_source,meta)
    values(published_id,null,content->>'name',content->>'category',(content->>'servings')::int,(content->>'minutes')::int,content->>'proteinSource',
      jsonb_build_object('visibility','community','owner_original',true,'total_minutes',(content->>'minutes')::int,'side','',
        -- 献立・買い物・食材フィルターにも、確認した材料だけを渡す。
        'ingredients_text',(select string_agg(s->>'text',E'\n' order by (s->>'position')::int) from jsonb_array_elements(content->'steps') s where s->>'phase'='seasoning'),
        'steps_text',(select string_agg(s->>'text',E'\n' order by (s->>'position')::int) from jsonb_array_elements(content->'steps') s where s->>'phase'='evening'))
      || case when content->>'scalable'='true' then '{"recipe_detail_version":2}'::jsonb else '{}'::jsonb end)
    on conflict(id) do update set name=excluded.name,category=excluded.category,servings_base=excluded.servings_base,
      cook_minutes=excluded.cook_minutes,protein_source=excluded.protein_source,meta=excluded.meta,archived_at=null;
  delete from public.recipe_steps where recipe_id=published_id;
  insert into public.recipe_steps(recipe_id,phase,position,text)
    select published_id,s->>'phase',(s->>'position')::int,s->>'text' from jsonb_array_elements(content->'steps') s;
  insert into public.recipe_publications(source_recipe_id,public_recipe_id,owner_id,state,source_revision)
    values(target_id,published_id,auth.uid(),'published',preview->>'revision')
    on conflict(source_recipe_id) do update set state='published',version=recipe_publications.version+1,
      source_revision=excluded.source_revision,updated_at=now();
  return published_id;
end $$;
revoke all on function kondate_private.publish_original_recipe(uuid,text,integer,boolean) from public, anon;
grant execute on function kondate_private.publish_original_recipe(uuid,text,integer,boolean) to authenticated;
create function public.publish_original_recipe(target_id uuid, expected_revision text, expected_version integer, original_confirmed boolean)
returns uuid language sql security invoker set search_path = '' as $$
  select kondate_private.publish_original_recipe(target_id,expected_revision,expected_version,original_confirmed);
$$;
revoke all on function public.publish_original_recipe(uuid,text,integer,boolean) from public, anon;
grant execute on function public.publish_original_recipe(uuid,text,integer,boolean) to authenticated;

create function kondate_private.withdraw_original_recipe(target_id uuid, expected_version integer)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.recipe_publications;
begin
  if auth.uid() is null or not exists(select 1 from public.recipe_permission_owner where user_id=auth.uid())
    then raise exception 'publication_forbidden' using errcode='42501'; end if;
  perform 1 from public.recipes where id=target_id for update;
  select * into p from public.recipe_publications where source_recipe_id=target_id and owner_id=auth.uid() for update;
  if p.public_recipe_id is null then raise exception 'publication_not_found'; end if;
  if p.version is distinct from expected_version then raise exception 'publication_changed'; end if;
  update public.recipes set archived_at=now() where id=p.public_recipe_id;
  insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
    select id,null,name,'owner-publication-withdrawn' from public.recipes where id=p.public_recipe_id on conflict do nothing;
  update public.recipe_publications set state='withdrawn',version=version+1,updated_at=now() where source_recipe_id=target_id;
end $$;
revoke all on function kondate_private.withdraw_original_recipe(uuid,integer) from public, anon;
grant execute on function kondate_private.withdraw_original_recipe(uuid,integer) to authenticated;
create function public.withdraw_original_recipe(target_id uuid, expected_version integer)
returns void language sql security invoker set search_path = '' as $$ select kondate_private.withdraw_original_recipe(target_id,expected_version); $$;
revoke all on function public.withdraw_original_recipe(uuid,integer) from public, anon;
grant execute on function public.withdraw_original_recipe(uuid,integer) to authenticated;

-- 原本・アカウント削除時に公開コピーだけが残って閲覧されることを防ぐ。
create function kondate_private.withdraw_deleted_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.recipes set archived_at=now() where id=old.public_recipe_id;
  insert into public.recipe_content_holds(recipe_id,household_id,recipe_name,review_key)
    select id,null,name,'owner-publication-withdrawn' from public.recipes where id=old.public_recipe_id on conflict do nothing;
  return old;
end $$;
revoke all on function kondate_private.withdraw_deleted_publication() from public, anon, authenticated;
create trigger withdraw_deleted_publication before delete on public.recipe_publications
for each row execute function kondate_private.withdraw_deleted_publication();
