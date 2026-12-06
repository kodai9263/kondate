-- 写真の取り込み来歴を保存し、既存のremember_recipe_originで公開禁止を永続化する。
-- 新しい履歴テーブルは作らず、保存の権限・版検証・再試行判定を維持する。
CREATE OR REPLACE FUNCTION public.household_recipe_editor(target_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.recipes%rowtype; fields jsonb; n public.recipe_nutrition%rowtype;
begin
  if exists(select 1 from public.recipe_content_holds where recipe_id=target_id) then raise exception 'recipe_not_found'; end if;
  if auth.uid() is null or public.current_household_id() is null then raise exception 'unauthenticated'; end if;
  if not coalesce(public.can_use_breakfast_settings(),false) then raise exception 'family_access_required'; end if;
  select * into r from public.recipes where id=target_id and household_id=public.current_household_id() and archived_at is null and category <> 'breakfast' and coalesce(meta->>'step_customization','false') <> 'true';
  if not found then raise exception 'recipe_not_found'; end if;
  select * into n from public.recipe_nutrition where recipe_id=target_id;
  fields := jsonb_build_object('name',r.name,'side',coalesce(r.meta->>'side',''),'cookMinutes',coalesce((r.meta->>'total_minutes')::int,r.cook_minutes),'servings',r.servings_base,'proteinSource',r.protein_source,
    'ingredients',coalesce((select string_agg(text,E'\n' order by position) from public.recipe_steps where recipe_id=target_id and phase='seasoning'),r.meta->>'ingredients_text',''),
    'morning',coalesce((select string_agg(text,E'\n' order by position) from public.recipe_steps where recipe_id=target_id and phase='morning'),''),
    'steps',coalesce((select string_agg(text,E'\n' order by position) from public.recipe_steps where recipe_id=target_id and phase='evening'),''),
    'energyKcal',n.energy_kcal,'proteinG',n.protein_g,'fatG',n.fat_g,'carbsG',n.carbs_g,'fiberG',n.fiber_g,'saltG',n.salt_g,'vegetablesG',n.vegetables_g);
  -- 写真の来歴だけを編集画面へ返し、手入力・URL料理の既存revisionは変えない。
  if r.meta->>'import_method'='photo' then
    fields := fields || jsonb_build_object('importMethod','photo');
  end if;
  return jsonb_build_object('fields',fields,'revision',md5(fields::text));
end $function$
;


-- 対応元の確認済み入力だけを家族内へ保存する。公開・保留解除は行わない。
CREATE OR REPLACE FUNCTION public.save_household_recipe_editor(target_id uuid, request_id uuid, expected_revision text, fields jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.recipes%rowtype; household uuid := public.current_household_id(); current_editor jsonb; k text; lim numeric;
begin
  if exists(select 1 from public.recipe_content_holds where recipe_id=target_id) then raise exception 'recipe_not_found'; end if;
  if auth.uid() is null or household is null then raise exception 'unauthenticated'; end if;
  if not coalesce(public.can_use_breakfast_settings(),false) then raise exception 'family_access_required'; end if;
  if target_id is null or request_id is null then raise exception 'invalid_recipe'; end if;
  -- 同じ保存の再試行でも重複登録しない。同じ料理への保存を直列化する。
  perform pg_advisory_xact_lock(hashtextextended(target_id::text,0));
  select * into r from public.recipes where id=target_id for update;
  if found then
    if r.household_id is distinct from household or r.archived_at is not null or r.category='breakfast' or r.meta->>'step_customization'='true' then raise exception 'recipe_not_found'; end if;
    if r.meta->>'editor_request_id'=request_id::text then return target_id; end if;
    current_editor := public.household_recipe_editor(target_id);
    if expected_revision is null or expected_revision is distinct from current_editor->>'revision' then raise exception 'recipe_changed'; end if;
  elsif expected_revision is not null then raise exception 'recipe_not_found';
  end if;
  -- 写真由来の記録を許可し、異なる取り込み経路のメタデータ混在は拒否する。
  if fields ? 'importMethod' and (
    jsonb_typeof(fields->'importMethod') is distinct from 'string' or
    fields->>'importMethod' <> 'photo' or
    fields ?| array['sourceUrl','sourceServingsText','importConfirmed']
  ) then raise exception 'invalid_recipe'; end if;
  -- 対応URLと確認をDBでも検証する。これは掲載許諾の証明には用いない。
  if fields ? 'sourceUrl' and (
    coalesce(fields->>'sourceUrl','') !~ '^https://www\.kikkoman\.co\.jp/homecook/search/recipe/[0-9]{8,12}/$' or
    coalesce(fields->>'importConfirmed','') <> 'yes' or
    jsonb_typeof(fields->'sourceServingsText') is distinct from 'string' or
    length(fields->>'sourceServingsText') > 80
  ) then raise exception 'recipe_import_paused'; end if;
  if jsonb_typeof(fields) is distinct from 'object' or
    length(trim(coalesce(fields->>'name',''))) not between 1 and 80 or
    length(coalesce(fields->>'side','')) > 120 or
    length(trim(coalesce(fields->>'ingredients',''))) not between 1 and 4000 or
    length(trim(coalesce(fields->>'steps',''))) not between 1 and 4000 or
    length(coalesce(fields->>'morning','')) > 4000 or
    coalesce(fields->>'proteinSource','') not in ('fish','meat','soy','egg','noodle') or
    coalesce((fields->>'cookMinutes')::numeric,-1) not between 1 and 240 or
    (fields->>'cookMinutes')::numeric <> trunc((fields->>'cookMinutes')::numeric) or
    coalesce((fields->>'servings')::numeric,-1) not between 1 and 20 or
    (fields->>'servings')::numeric <> trunc((fields->>'servings')::numeric)
  then raise exception 'invalid_recipe'; end if;
  foreach k in array array['energyKcal','proteinG','fatG','carbsG','fiberG','saltG','vegetablesG'] loop
    lim := case k when 'energyKcal' then 5000 when 'carbsG' then 1000 when 'fiberG' then 200 when 'saltG' then 100 when 'vegetablesG' then 2000 else 500 end;
    if fields ? k and (jsonb_typeof(fields->k) is distinct from 'number' or (fields->>k)::numeric not between 0 and lim) then raise exception 'invalid_recipe'; end if;
  end loop;
  if r.id is null then
    insert into public.recipes(id,household_id,name,category,servings_base,cook_minutes,protein_source,meta)
    values(target_id,household,trim(fields->>'name'),'main',(fields->>'servings')::int,(fields->>'cookMinutes')::int,fields->>'proteinSource','{}');
  end if;
  update public.recipes set name=trim(fields->>'name'),servings_base=(fields->>'servings')::int,cook_minutes=(fields->>'cookMinutes')::int,protein_source=fields->>'proteinSource',
    meta=((case when fields->>'importMethod'='photo' then meta - array['source_url','source_name','source_servings_text'] else meta end) - 'recipe_detail_version') || jsonb_build_object('side',fields->>'side','ingredients_text',fields->>'ingredients','steps_text',fields->>'steps','total_minutes',(fields->>'cookMinutes')::int,'editor_request_id',request_id::text)
      || case when fields->>'importMethod'='photo' then jsonb_build_object('import_method','photo','import_visibility','household')
        when fields ? 'sourceUrl' then jsonb_build_object('source_url',fields->>'sourceUrl','import_visibility','household','source_name','キッコーマン','source_servings_text',fields->>'sourceServingsText','import_method','kikkoman-structured-v1') else '{}'::jsonb end
  where id=target_id and household_id=household;
  -- 栄養入力のない保存では既存値を保持し、新規料理は未登録のままにする。旧版の栄養付き保存も受け付ける。
  if fields ? 'energyKcal' then
    if not fields ?& array['proteinG','fatG','carbsG','fiberG','saltG','vegetablesG'] then raise exception 'invalid_recipe'; end if;
  insert into public.recipe_nutrition(recipe_id,energy_kcal,protein_g,fat_g,carbs_g,fiber_g,salt_g,vegetables_g,source)
  values(target_id,(fields->>'energyKcal')::numeric,(fields->>'proteinG')::numeric,(fields->>'fatG')::numeric,(fields->>'carbsG')::numeric,(fields->>'fiberG')::numeric,(fields->>'saltG')::numeric,(fields->>'vegetablesG')::numeric,'user_estimate')
  on conflict(recipe_id) do update set energy_kcal=excluded.energy_kcal,protein_g=excluded.protein_g,fat_g=excluded.fat_g,carbs_g=excluded.carbs_g,fiber_g=excluded.fiber_g,salt_g=excluded.salt_g,vegetables_g=excluded.vegetables_g,source=excluded.source;
  elsif fields ?| array['proteinG','fatG','carbsG','fiberG','saltG','vegetablesG'] then
    raise exception 'invalid_recipe';
  end if;
  -- 材料・工程はまとめて置換する。工程に紐づくチェックはFKで解除される。
  delete from public.recipe_steps where recipe_id=target_id;
  delete from public.recipe_ingredients where recipe_id=target_id;
  insert into public.recipe_steps(recipe_id,phase,position,text)
  select target_id,phase,line.position::int-1,trim(line.text)
  from (values ('seasoning',fields->>'ingredients'),('morning',fields->>'morning'),('evening',fields->>'steps')) as sections(phase,body)
  cross join lateral regexp_split_to_table(coalesce(body,''),E'\r?\n') with ordinality as line(text,position) where trim(line.text)<>'';
  return target_id;
end $function$
;
