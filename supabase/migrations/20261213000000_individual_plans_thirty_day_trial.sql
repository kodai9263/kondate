-- 既存契約の価格・期限・旧14日体験は変更せず、新規登録だけ30日にする。
alter table public.household_free_trials drop constraint free_trial_fourteen_days;
alter table public.household_free_trials add constraint free_trial_supported_duration
  check (expires_at = started_at + interval '336 hours' or expires_at = started_at + interval '720 hours');
alter table public.household_free_trials add column sharing_enabled boolean not null default false;
-- 旧家庭の代表者は推測して埋めず、新30日体験の作成者だけを固定する。
alter table public.household_free_trials add column primary_user_id uuid;
create or replace function kondate_private.initialize_free_trial()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.household_free_trials(household_id,started_at,expires_at,sharing_enabled)
    values(new.id,new.created_at,new.created_at + interval '720 hours',true);
  return new;
end;
$$;

-- 世帯作成直後の最初のプロフィールを代表にする。後から参加した古いアカウントへ移らない。
create function kondate_private.assign_trial_primary_user() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- 明示的な退会・所属移動のときだけ、残った登録済み家族へ体験の代表を引き継ぐ。
  -- 体験の開始・終了日時と、個人契約の購入者IDは変更しない。
  if tg_op <> 'INSERT' then
    if tg_op='DELETE' or new.household_id is distinct from old.household_id then
      update public.household_free_trials t set primary_user_id=(
        select p.id from public.profiles p join auth.users u on u.id=p.id
        where p.household_id=old.household_id and not u.is_anonymous order by p.created_at,p.id limit 1)
      where t.household_id=old.household_id and t.primary_user_id=old.id;
    end if;
  end if;
  if tg_op <> 'DELETE' then
    update public.household_free_trials set primary_user_id=new.id
    where household_id=new.household_id and sharing_enabled and primary_user_id is null;
    return new;
  end if;
  return old;
end;
$$;
revoke all on function kondate_private.assign_trial_primary_user() from public,anon,authenticated;
create trigger assign_trial_primary_user after insert or update of household_id or delete on public.profiles
for each row execute function kondate_private.assign_trial_primary_user();

-- 購入者は購入情報から固定する。既存の参加順から購入者を推測しない。
-- 退会後も古い購入を他メンバーへ移さないため、識別子はAuth削除で置き換えない。
alter table public.household_subscriptions add column billing_user_id uuid;
alter table public.household_apple_subscriptions add column billing_user_id uuid;
alter table public.household_subscriptions add constraint individual_subscription_owner_required
  check (plan_id not in ('individual_monthly','individual_yearly') or billing_user_id is not null);
alter table public.household_apple_subscriptions add constraint individual_apple_owner_required
  check (plan_id not in ('individual_monthly','individual_yearly') or billing_user_id is not null);
alter table public.apple_subscription_transactions drop constraint apple_subscription_transactions_product_id_check;
alter table public.apple_subscription_transactions drop constraint apple_subscription_transactions_plan_id_check;
alter table public.apple_subscription_transactions add constraint apple_transaction_product_plan
  check ((product_id,plan_id) in (
    ('app.kyounogohan.mobile.family.monthly','family_monthly'),
    ('app.kyounogohan.mobile.family.yearly','family_yearly'),
    ('app.kyounogohan.mobile.individual.monthly','individual_monthly'),
    ('app.kyounogohan.mobile.individual.yearly','individual_yearly')));

-- 複数ストアの契約が併存した場合は有効な家族契約を優先する。
-- 失効した個人契約の購入者も保持し、基本アクセスを別の参加者へ移さない。
create or replace view public.household_billing_access with (security_invoker=true) as
select h.id as household_id, coalesce(b.plan_id,'free') as plan_id,
  coalesce(b.status,'free') as status, b.current_period_end,
  s.stripe_customer_id,s.stripe_subscription_id,coalesce(b.cancel_at_period_end,false) as cancel_at_period_end,
  s.monitor_started_at,coalesce(b.provider,'none') as provider,b.billing_user_id
from public.households h
left join public.household_subscriptions s on s.household_id=h.id
left join lateral (
  select candidate.* from (
    select a.plan_id,a.status,a.current_period_end,false as cancel_at_period_end,'apple'::text as provider,a.billing_user_id
      from public.household_apple_subscriptions a where a.household_id=h.id
    union all
    select s.plan_id,s.status,s.current_period_end,s.cancel_at_period_end,
      case when s.stripe_customer_id is not null then 'stripe' else 'none' end,s.billing_user_id
      where s.household_id is not null
  ) candidate
  order by (candidate.status in ('active','trialing') and (candidate.current_period_end is null or candidate.current_period_end>now())) desc,
    (candidate.status in ('active','trialing') and (candidate.current_period_end is null or candidate.current_period_end>now())
      and candidate.plan_id in ('family_monthly','family_yearly')) desc,
    (candidate.plan_id in ('individual_monthly','individual_yearly') and candidate.billing_user_id is not null) desc,
    (candidate.plan_id <> 'free') desc,
    case when candidate.status not in ('active','trialing') or candidate.current_period_end<=now() then candidate.current_period_end end desc nulls last,
    (candidate.provider='apple') desc
  limit 1
) b on true;

create function kondate_private.household_can_share(h uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.household_billing_access b where b.household_id=h
    and b.plan_id in ('family_monthly','family_yearly') and b.status in ('active','trialing')
    and (b.current_period_end is null or b.current_period_end>now()))
  or exists(select 1 from public.household_free_trials t where t.household_id=h and t.sharing_enabled
    and t.started_at<=now() and t.expires_at>now());
$$;
revoke all on function kondate_private.household_can_share(uuid) from public,anon,authenticated;

-- 任意ユーザーを受け取る内部関数はクライアントへ公開しない。
create function kondate_private.access_for_user(target_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  h uuid; b record; t record; anonymous boolean; paid boolean := false;
  trial_active boolean := false; sharing boolean := false; accessible boolean := false; base_user uuid;
begin
  select p.household_id,u.is_anonymous into h,anonymous from public.profiles p
    join auth.users u on u.id=p.id where p.id=target_user_id;
  if h is null then return jsonb_build_object('planId','free','hasPaidPlan',false,'canPlan',false,
    'canShare',false,'canAccess',false,'canPurchase',false,'trialActive',false,'trialExpiresAt',null,'billingUserId',null); end if;
  select * into b from public.household_billing_access where household_id=h;
  select * into t from public.household_free_trials where household_id=h;
  paid := coalesce(b.plan_id in ('individual_monthly','individual_yearly','family_monthly','family_yearly')
    and b.status in ('active','trialing') and (b.current_period_end is null or b.current_period_end>now()),false);
  trial_active := coalesce(t.started_at<=now() and t.expires_at>now() and (not anonymous or t.sharing_enabled),false);
  sharing := coalesce((paid and b.plan_id in ('family_monthly','family_yearly')) or (trial_active and t.sharing_enabled),false);
  -- 個人購入者、新30日体験の作成者を固定。旧家庭だけ従来の代表判定を残す。
  if b.plan_id in ('individual_monthly','individual_yearly') then base_user := b.billing_user_id;
  elsif t.primary_user_id is not null then base_user := t.primary_user_id;
  else select id into base_user from public.profiles where household_id=h order by created_at,id limit 1; end if;
  accessible := sharing or coalesce(base_user=target_user_id,false);
  return jsonb_build_object('planId',coalesce(b.plan_id,'free'),'hasPaidPlan',paid,
    'canPlan',accessible and (paid or trial_active),'canShare',accessible and sharing,'canAccess',accessible,
    'canPurchase',accessible and not anonymous and not paid and not trial_active,
    'trialActive',trial_active,'trialExpiresAt',t.expires_at,'billingUserId',b.billing_user_id);
end;
$$;
revoke all on function kondate_private.access_for_user(uuid) from public,anon,authenticated;
grant usage on schema kondate_private to service_role;
grant execute on function kondate_private.access_for_user(uuid) to service_role;

create function public.get_household_access() returns jsonb
language sql stable security definer set search_path='' as $$ select kondate_private.access_for_user((select auth.uid())); $$;
revoke all on function public.get_household_access() from public,anon;
grant execute on function public.get_household_access() to authenticated;
create function public.can_access_household_data() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((kondate_private.access_for_user((select auth.uid()))->>'canAccess')::boolean,false);
$$;
revoke all on function public.can_access_household_data() from public,anon;
grant execute on function public.can_access_household_data() to authenticated;
create or replace function public.can_use_breakfast_settings() returns boolean
language sql stable security definer set search_path='' as $$ select public.can_access_household_data(); $$;
create or replace function kondate_private.has_planning_access(h uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select h=public.current_household_id()
    and coalesce((kondate_private.access_for_user((select auth.uid()))->>'canPlan')::boolean,false)
    and (coalesce((kondate_private.access_for_user((select auth.uid()))->>'hasPaidPlan')::boolean,false)
      or exists(select 1 from public.household_first_weeks where household_id=h));
$$;

create or replace function public.household_has_active_subscription(target_household_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.household_billing_access b where b.household_id=target_household_id
    and b.plan_id in ('individual_monthly','individual_yearly','family_monthly','family_yearly')
    and b.status in ('active','trialing') and (b.current_period_end is null or b.current_period_end>now()));
$$;

-- 招待者・参加者の両方で同じ共有権限を確認する。
drop policy "household invites creatable" on public.household_invites;
create policy "household invites creatable" on public.household_invites for insert to authenticated with check (
  household_id=(select public.current_household_id()) and created_by=(select auth.uid())
  and not coalesce((select auth.jwt()->>'is_anonymous')::boolean,false)
  and accepted_at is null and accepted_by is null and revoked_at is null
  and coalesce(((select public.get_household_access())->>'canShare')::boolean,false));
create or replace function public.get_household_invite(invite_token_input uuid)
returns table (household_name text,expires_at timestamptz,accepted_at timestamptz)
language sql stable security definer set search_path='' as $$
  select h.name,i.expires_at,i.accepted_at from public.household_invites i join public.households h on h.id=i.household_id
  where i.invite_token=invite_token_input and i.revoked_at is null and kondate_private.household_can_share(h.id)
    and ((i.expires_at>now() and i.accepted_at is null) or (i.accepted_by=(select auth.uid())
      and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.household_id=i.household_id))) limit 1;
$$;

create or replace function public.join_household_invite(target_user_id uuid, invite_token_input uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  invitation public.household_invites%rowtype;
  previous_household_id uuid;
begin
  select * into invitation from public.household_invites
  where invite_token = invite_token_input for update;

  if invitation.id is null or invitation.revoked_at is not null then
    raise exception 'invite is invalid or revoked';
  end if;

  select household_id into previous_household_id from public.profiles
  where id = target_user_id for update;

  if invitation.accepted_by = target_user_id and previous_household_id = invitation.household_id then
    if not kondate_private.household_can_share(invitation.household_id) then raise exception 'family subscription required'; end if;
    return invitation.household_id;
  end if;
  if invitation.expires_at <= now() or invitation.accepted_at is not null then
    raise exception 'invite is invalid or expired';
  end if;
  if not kondate_private.household_can_share(invitation.household_id) then
    raise exception 'family subscription required';
  end if;
  if previous_household_id = invitation.household_id then
    return invitation.household_id;
  end if;

  -- 別グループへの移動後に、古い招待者が新しい参加を解除できないようにする。
  update public.household_invites set revoked_at = now()
  where accepted_by = target_user_id and revoked_at is null;

  perform set_config('app.allow_household_transfer', 'on', true);
  if previous_household_id is null then
    insert into public.profiles (id, household_id, display_name)
    values (target_user_id, invitation.household_id, '家族');
  else
    update public.profiles set household_id = invitation.household_id where id = target_user_id;
  end if;
  perform set_config('app.allow_household_transfer', 'off', true);

  update public.household_invites set accepted_by = target_user_id, accepted_at = now()
  where id = invitation.id;
  return invitation.household_id;
end;
$$;

-- 表示だけでなく、Supabase直接接続からの家族データ読み書きも遮断する。
-- 契約・本人プロフィールはプラン選択や退会確認に必要なため対象外。
do $$
declare table_name text;
begin
  foreach table_name in array array['family_members','plan_entries','task_states','shopping_lists','shopping_items',
    'household_settings','meal_feedback','meal_preferences','household_recipe_exclusions','household_breakfast_versions',
    'household_first_weeks','recipe_favorites','shopping_completions','side_dishes'] loop
    execute format('create policy subscription_member_access on public.%I as restrictive for all to authenticated using ((select public.can_access_household_data())) with check ((select public.can_access_household_data()))',table_name);
  end loop;
end;
$$;
create policy subscription_recipe_access on public.recipes as restrictive for all to authenticated
  using (household_id is null or (select public.can_access_household_data()))
  with check (household_id is null or (select public.can_access_household_data()));
create policy subscription_template_access on public.menu_templates as restrictive for all to authenticated
  using (household_id is null or (select public.can_access_household_data()))
  with check (household_id is null or (select public.can_access_household_data()));
create policy subscription_storage_access on storage.objects as restrictive for all to authenticated
  using (bucket_id<>'recipe-images' or (select public.can_access_household_data()))
  with check (bucket_id<>'recipe-images' or (select public.can_access_household_data()));

create or replace function public.set_task_checked(
  target_plan_entry_id uuid,
  target_step_id uuid,
  target_checked boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(kondate_private.has_planning_access(public.current_household_id()),false) then raise exception 'paid_plan_required'; end if;
  if not exists (
    select 1
    from public.plan_entries pe
    join public.recipe_steps rs on rs.recipe_id = pe.recipe_id
    where pe.id = target_plan_entry_id
      and pe.household_id = public.current_household_id()
      and rs.id = target_step_id
  ) then
    raise exception 'task_not_found';
  end if;

  insert into public.task_states (plan_entry_id, step_id, checked, checked_by, checked_at)
  values (
    target_plan_entry_id,
    target_step_id,
    target_checked,
    case when target_checked then (select auth.uid()) else null end,
    now()
  )
  on conflict (plan_entry_id, step_id)
  do update set
    checked = excluded.checked,
    checked_by = excluded.checked_by,
    checked_at = excluded.checked_at;

  return target_checked;
end;
$$;

create or replace function public.update_current_household_account(
  display_name_input text,
  household_name_input text,
  adult_count_input integer,
  child_count_input integer,
  shopping_day_input integer,
  allergies_input text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_user_id uuid := (select auth.uid());
  target_household_id uuid;
  normalized_allergies text[] := coalesce(allergies_input, '{}'::text[]);
begin
  if not public.can_access_household_data() then raise exception 'family_access_required'; end if;
  if target_user_id is null then
    raise exception using errcode = '28000', message = 'authentication required';
  end if;

  if char_length(trim(display_name_input)) not between 1 and 40
    or char_length(trim(household_name_input)) not between 1 and 60
    or adult_count_input not between 1 and 10
    or child_count_input not between 0 and 10
    or shopping_day_input not between 0 and 6
    or cardinality(normalized_allergies) > 30
    or exists (
      select 1
      from unnest(normalized_allergies) as allergy
      where allergy is null or char_length(trim(allergy)) not between 1 and 40
    )
  then
    raise exception using errcode = '22023', message = 'invalid account settings';
  end if;

  select profile.household_id
  into target_household_id
  from public.profiles as profile
  where profile.id = target_user_id;

  if target_household_id is null then
    raise exception using errcode = 'P0002', message = 'profile not found';
  end if;

  update public.profiles
  set display_name = trim(display_name_input)
  where id = target_user_id;

  update public.households
  set name = trim(household_name_input)
  where id = target_household_id;

  insert into public.household_settings (
    household_id,
    default_servings,
    adult_count,
    child_count,
    shopping_day,
    allergies
  )
  values (
    target_household_id,
    ceil(adult_count_input + child_count_input * 0.6)::integer,
    adult_count_input,
    child_count_input,
    shopping_day_input,
    normalized_allergies
  )
  on conflict (household_id) do update set
    default_servings = excluded.default_servings,
    adult_count = excluded.adult_count,
    child_count = excluded.child_count,
    shopping_day = excluded.shopping_day,
    allergies = excluded.allergies;
end;
$$;

create or replace function public.update_current_household_account(
  display_name_input text,
  household_name_input text,
  adult_count_input integer,
  child_count_input integer,
  shopping_day_input integer,
  allergies_input text[],
  breakfast_choices_input text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_user_id uuid := (select auth.uid());
  target_household_id uuid;
  normalized_allergies text[] := coalesce(allergies_input, '{}'::text[]);
  normalized_breakfast_choices text[] := coalesce(breakfast_choices_input, '{}'::text[]);
begin
  if not public.can_access_household_data() then raise exception 'family_access_required'; end if;
  if target_user_id is null then
    raise exception using errcode = '28000', message = 'authentication required';
  end if;

  if char_length(trim(display_name_input)) not between 1 and 40
    or char_length(trim(household_name_input)) not between 1 and 60
    or adult_count_input not between 1 and 10
    or child_count_input not between 0 and 10
    or shopping_day_input not between 0 and 6
    or cardinality(normalized_allergies) > 30
    or cardinality(normalized_breakfast_choices) > 10
    or not normalized_breakfast_choices <@ array['A','B','C','D','E','F','G','H','I','J']::text[]
    or exists (
      select 1 from unnest(normalized_allergies) as allergy
      where allergy is null or char_length(trim(allergy)) not between 1 and 40
    )
  then
    raise exception using errcode = '22023', message = 'invalid account settings';
  end if;

  select profile.household_id into target_household_id
  from public.profiles as profile where profile.id = target_user_id;
  if target_household_id is null then
    raise exception using errcode = 'P0002', message = 'profile not found';
  end if;

  update public.profiles set display_name = trim(display_name_input) where id = target_user_id;
  update public.households set name = trim(household_name_input) where id = target_household_id;

  insert into public.household_settings (
    household_id, default_servings, adult_count, child_count, shopping_day, allergies, breakfast_choices
  ) values (
    target_household_id, ceil(adult_count_input + child_count_input * 0.6)::integer,
    adult_count_input, child_count_input, shopping_day_input, normalized_allergies, normalized_breakfast_choices
  )
  on conflict (household_id) do update set
    default_servings = excluded.default_servings,
    adult_count = excluded.adult_count,
    child_count = excluded.child_count,
    shopping_day = excluded.shopping_day,
    allergies = excluded.allergies,
    breakfast_choices = excluded.breakfast_choices;
end;
$$;

create or replace function public.create_household_recipe(
  recipe_name text,
  recipe_side text,
  recipe_cook_minutes int,
  recipe_protein_source text,
  recipe_image_url text,
  recipe_ingredients text,
  recipe_steps text,
  nutrition_energy_kcal numeric,
  nutrition_protein_g numeric,
  nutrition_fat_g numeric,
  nutrition_carbs_g numeric,
  nutrition_fiber_g numeric,
  nutrition_salt_g numeric,
  nutrition_vegetables_g numeric,
  recipe_source_url text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_household_id uuid := public.current_household_id();
  created_recipe_id uuid;
  source_url text := nullif(trim(recipe_source_url), '');
  ingredients_text text := recipe_ingredients;
  steps_text text := recipe_steps;
begin
  if not public.can_access_household_data() then raise exception 'family_access_required'; end if;
  if target_household_id is null then
    raise exception 'authentication required';
  end if;

  if trim(recipe_name) = '' or recipe_cook_minutes < 0 then
    raise exception 'invalid recipe';
  end if;
  if source_url is not null and source_url !~ '^https://' then
    raise exception 'invalid source url';
  end if;

  insert into public.recipes (
    household_id, name, category, servings_base, cook_minutes,
    image_url, protein_source, meta
  ) values (
    target_household_id, trim(recipe_name), 'main', 4, recipe_cook_minutes,
    nullif(trim(recipe_image_url), ''), recipe_protein_source,
    jsonb_strip_nulls(jsonb_build_object(
      'side', recipe_side,
      'ingredients_text', recipe_ingredients,
      'steps_text', recipe_steps,
      'source_url', source_url
    ))
  ) returning id into created_recipe_id;

  insert into public.recipe_nutrition (
    recipe_id, energy_kcal, protein_g, fat_g, carbs_g,
    fiber_g, salt_g, vegetables_g, source
  ) values (
    created_recipe_id, nutrition_energy_kcal, nutrition_protein_g, nutrition_fat_g,
    nutrition_carbs_g, nutrition_fiber_g, nutrition_salt_g, nutrition_vegetables_g,
    'user_estimate'
  );

  insert into public.recipe_steps (recipe_id, phase, position, text)
  select created_recipe_id, 'seasoning', line.position::int - 1, trim(line.text)
  from regexp_split_to_table(ingredients_text, E'\r?\n') with ordinality as line(text, position)
  where trim(line.text) <> '';

  insert into public.recipe_steps (recipe_id, phase, position, text)
  select created_recipe_id, 'evening', line.position::int - 1, trim(line.text)
  from regexp_split_to_table(steps_text, E'\r?\n') with ordinality as line(text, position)
  where trim(line.text) <> '';

  return created_recipe_id;
end;
$$;

-- 出典URL追加前の14引数版も残っているため、権限確認を行う15引数版へ委譲する。
-- 既存の引数名を保ち、デフォルト引数を増やさずRPCの解決を曖昧にしない。
create or replace function public.create_household_recipe(
  recipe_name text,
  recipe_side text,
  recipe_cook_minutes int,
  recipe_protein_source text,
  recipe_image_url text,
  recipe_ingredients text,
  recipe_steps text,
  nutrition_energy_kcal numeric,
  nutrition_protein_g numeric,
  nutrition_fat_g numeric,
  nutrition_carbs_g numeric,
  nutrition_fiber_g numeric,
  nutrition_salt_g numeric,
  nutrition_vegetables_g numeric
)
returns uuid language sql security invoker set search_path='' as $$
  select public.create_household_recipe(
    recipe_name,recipe_side,recipe_cook_minutes,recipe_protein_source,recipe_image_url,
    recipe_ingredients,recipe_steps,nutrition_energy_kcal,nutrition_protein_g,nutrition_fat_g,
    nutrition_carbs_g,nutrition_fiber_g,nutrition_salt_g,nutrition_vegetables_g,null::text);
$$;

create or replace function public.broadcast_task_state_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare member_id uuid;
begin
  for member_id in
    select p.id from public.profiles p join public.plan_entries pe on pe.household_id = p.household_id
    where pe.id = new.plan_entry_id
      and coalesce((kondate_private.access_for_user(p.id)->>'canAccess')::boolean,false)
  loop
    perform realtime.broadcast_changes(
      'plan-entry:' || new.plan_entry_id::text || ':member:' || member_id::text,
      tg_op, tg_op, tg_table_name, tg_table_schema, new, old
    );
  end loop;
  return null;
end;
$$;

create or replace function public.broadcast_shopping_item_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid;
  target_list_id uuid := coalesce(new.list_id, old.list_id);
begin
  for member_id in
    select p.id from public.profiles p join public.shopping_lists sl on sl.household_id = p.household_id
    where sl.id = target_list_id
      and coalesce((kondate_private.access_for_user(p.id)->>'canAccess')::boolean,false)
  loop
    perform realtime.broadcast_changes(
      'shopping-list:' || target_list_id::text || ':member:' || member_id::text,
      tg_op, tg_op, tg_table_name, tg_table_schema, new, old
    );
  end loop;
  return null;
end;
$$;

create or replace function public.broadcast_shopping_period_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid;
  list_id uuid;
  today date := (timezone('Asia/Tokyo', now()))::date;
begin
  if row(new.shopping_day, new.shopping_period_mode, new.shopping_range_start, new.shopping_range_end)
    is not distinct from row(old.shopping_day, old.shopping_period_mode, old.shopping_range_start, old.shopping_range_end) then return null; end if;
  for list_id in select sl.id from public.shopping_lists sl where sl.household_id = new.household_id
    and sl.week_start in (
      today - ((extract(dow from today)::integer - new.shopping_day + 7) % 7) + ((7 - new.shopping_day) % 7),
      today - ((extract(dow from today)::integer - old.shopping_day + 7) % 7) + ((7 - old.shopping_day) % 7)
    ) loop
    for member_id in select p.id from public.profiles p where p.household_id = new.household_id
      and coalesce((kondate_private.access_for_user(p.id)->>'canAccess')::boolean,false) loop
      perform realtime.broadcast_changes(
        'shopping-list:' || list_id::text || ':member:' || member_id::text,
        'PERIOD_CHANGED', tg_op, tg_table_name, tg_table_schema, new, old
      );
    end loop;
  end loop;
  return null;
end;
$$;

create or replace function public.broadcast_shopping_completion_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  target_list_id uuid := coalesce(new.list_id, old.list_id);
  member_id uuid;
begin
  for member_id in
    select p.id from public.profiles p
    join public.shopping_lists sl on sl.household_id = p.household_id
    where sl.id = target_list_id
      and coalesce((kondate_private.access_for_user(p.id)->>'canAccess')::boolean,false)
  loop
    perform realtime.broadcast_changes(
      'shopping-list:' || target_list_id::text || ':member:' || member_id::text,
      'COMPLETION_CHANGED', tg_op, tg_table_name, tg_table_schema, new, old
    );
  end loop;
  return null;
end;
$$;

-- 購入者IDは署名検証済み取引の購入アカウントから確定する。
create function kondate_private.refresh_apple_subscription(h uuid) returns void
language plpgsql security definer set search_path='' as $$
declare best record; active boolean := true;
begin
  select t.*,a.user_id into best from public.apple_subscription_transactions t
    join public.apple_purchase_accounts a on a.token=t.app_account_token
    where t.household_id=h and a.deleted_at is null and t.revoked_at is null and not t.is_upgraded
      and t.expires_at>now() and (t.environment='Production' or a.sandbox_enabled)
    order by (t.plan_id in ('family_monthly','family_yearly')) desc,t.expires_at desc,t.signed_at desc limit 1;
  if not found then
    active := false;
    select t.*,a.user_id into best from public.apple_subscription_transactions t
      join public.apple_purchase_accounts a on a.token=t.app_account_token
      where t.household_id=h and a.deleted_at is null and (t.environment='Production' or a.sandbox_enabled)
      order by t.purchased_at desc,t.signed_at desc,t.expires_at desc limit 1;
    if not found then
      update public.household_apple_subscriptions set status='expired',current_period_end=least(current_period_end,now()),updated_at=now() where household_id=h;
      return;
    end if;
  end if;
  insert into public.household_apple_subscriptions(household_id,plan_id,status,current_period_end,billing_user_id)
    values(h,best.plan_id,case when active then 'active' else 'expired' end,best.expires_at,best.user_id)
  on conflict(household_id) do update set plan_id=excluded.plan_id,status=excluded.status,
    current_period_end=excluded.current_period_end,billing_user_id=excluded.billing_user_id,updated_at=now();
end;
$$;
revoke all on function kondate_private.refresh_apple_subscription(uuid) from public,anon,authenticated;
grant execute on function kondate_private.refresh_apple_subscription(uuid) to service_role;

create or replace function public.record_apple_transaction(tx jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  account public.apple_purchase_accounts%rowtype;
  existing public.apple_subscription_transactions%rowtype;
  best public.apple_subscription_transactions%rowtype;
begin
  select * into strict account from public.apple_purchase_accounts where token = (tx->>'app_account_token')::uuid for update;
  if account.deleted_at is not null then return; end if;
  if tx->>'environment' = 'Sandbox' and not account.sandbox_enabled then
    raise exception 'sandbox_not_allowed';
  end if;
  -- 同じ家族の別購入者から届く更新も直列化する。
  perform pg_advisory_xact_lock(hashtextextended(account.household_id::text, 0));
  select * into strict account from public.apple_purchase_accounts where token=(tx->>'app_account_token')::uuid;
  if account.deleted_at is not null then return; end if;
  select * into existing from public.apple_subscription_transactions
    where environment = tx->>'environment' and original_transaction_id = tx->>'original_transaction_id' limit 1;
  if found and existing.app_account_token <> account.token then raise exception 'purchase_owner_mismatch'; end if;
  select * into existing from public.apple_subscription_transactions
    where environment = tx->>'environment' and transaction_id = tx->>'transaction_id';
  if found and (existing.app_account_token <> account.token or existing.original_transaction_id <> tx->>'original_transaction_id') then
    raise exception 'purchase_owner_mismatch';
  end if;
  insert into public.apple_subscription_transactions(environment,transaction_id,original_transaction_id,app_account_token,household_id,
    product_id,plan_id,purchased_at,expires_at,signed_at,revoked_at,is_upgraded)
  values(tx->>'environment',tx->>'transaction_id',tx->>'original_transaction_id',account.token,account.household_id,
    tx->>'product_id',tx->>'plan_id',(tx->>'purchased_at')::timestamptz,(tx->>'expires_at')::timestamptz,
    (tx->>'signed_at')::timestamptz,(tx->>'revoked_at')::timestamptz,(tx->>'is_upgraded')::boolean)
  on conflict(environment,transaction_id) do update set
    expires_at = excluded.expires_at, signed_at = excluded.signed_at, revoked_at = excluded.revoked_at,
    is_upgraded = excluded.is_upgraded, updated_at = now()
  where excluded.signed_at > apple_subscription_transactions.signed_at;
  perform kondate_private.refresh_apple_subscription(account.household_id);
end;
$$;

create or replace function public.begin_account_deletion(target_user_id uuid)
returns table (request_id uuid, household_id uuid, last_member boolean, status text)
language plpgsql security definer set search_path = '' as $$
declare
  existing public.account_deletion_requests%rowtype;
  target_household uuid;
  remaining_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(target_user_id::text));
  select * into existing from public.account_deletion_requests where user_id = target_user_id for update;
  if found then
    return query select existing.id, existing.household_id, existing.last_member, existing.status;
    return;
  end if;

  select p.household_id into target_household from public.profiles p where p.id = target_user_id;
  if target_household is null then raise exception 'profile_not_found'; end if;
  -- Apple通知と同じ家族単位のロックで削除・取引保存の競合を防ぐ。
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_household::text, 0));
  perform 1 from public.households h where h.id = target_household for update;
  select count(*) into remaining_count from public.profiles p where p.household_id = target_household;

  insert into public.account_deletion_requests (user_id, household_id, last_member, storage_objects)
  values (target_user_id, target_household, remaining_count = 1,
    (select coalesce(jsonb_agg(jsonb_build_object('bucket',o.bucket_id,'name',o.name)), '[]')
     from storage.objects o where o.owner_id = target_user_id::text
       or (remaining_count = 1 and o.bucket_id='recipe-images' and starts_with(o.name,target_household::text || '/'))))
  returning * into existing;

  update public.household_invites i set revoked_at = now()
    where (created_by = target_user_id or (remaining_count = 1 and i.household_id = target_household))
      and revoked_at is null;
  update public.task_states set checked_by = null where checked_by = target_user_id;
  update public.shopping_items set checked_by = null where checked_by = target_user_id;
  update public.shopping_completions set completed_by = null where completed_by = target_user_id;

  delete from public.apple_subscription_transactions
    where app_account_token in (select token from public.apple_purchase_accounts where user_id=target_user_id);
  update public.apple_purchase_accounts set user_id=null, household_id=null, deleted_at=now(), sandbox_enabled=false
    where user_id=target_user_id;
  perform kondate_private.refresh_apple_subscription(target_household);
  delete from public.profiles where id = target_user_id;
  return query select existing.id, existing.household_id, existing.last_member, existing.status;
end;
$$;

create or replace function public.reserve_recipe_photo_import_quota(target_user_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  at_time timestamptz;
  usage_day_jst date;
  month_jst date;
  family_id uuid;
  quota_tier text := 'free';
  quota_limit integer := 3;
  used_count integer;
  global_count integer;
  reservation_id uuid;
begin
  -- 日付をまたぐ同時実行・予約の確定も同じ順序で直列化する。
  perform pg_advisory_xact_lock(73142, 30);
  at_time := clock_timestamp();
  usage_day_jst := (at_time at time zone 'Asia/Tokyo')::date;
  month_jst := date_trunc('month', at_time at time zone 'Asia/Tokyo')::date;
  select household_id into family_id from public.profiles where id = target_user_id;
  if family_id is null then return jsonb_build_object('error', 'family_access_required'); end if;

  if not coalesce((kondate_private.access_for_user(target_user_id)->>'canAccess')::boolean,false) then
    return jsonb_build_object('error','family_access_required');
  end if;

  -- 無料体験は3回のまま。個人・家族の実課金のみ共通の月30回枠を使う。
  if exists(select 1 from public.household_billing_access
    where household_id = family_id and plan_id in ('individual_monthly','individual_yearly','family_monthly','family_yearly')
      and status = 'active' and current_period_end > at_time) then
    quota_tier := 'family'; quota_limit := 30;
  end if;
  select count(*) into used_count from public.recipe_photo_import_requests
    where tier = quota_tier
      and ((quota_tier = 'free' and user_id = target_user_id)
        or (quota_tier = 'family' and household_id = family_id and usage_month = month_jst))
      and (state = 'succeeded' or (state = 'reserved' and expires_at > at_time));
  if used_count >= quota_limit then
    return jsonb_build_object('error', case when quota_tier = 'free' then 'photo_import_free_limit' else 'photo_import_monthly_limit' end);
  end if;

  -- 利用者の成功回数とは別に、失敗も含む外部API送信の全体上限を維持する。
  insert into public.recipe_photo_import_daily_totals(usage_day) values (usage_day_jst) on conflict do nothing;
  select request_count into global_count from public.recipe_photo_import_daily_totals where usage_day = usage_day_jst for update;
  if global_count >= 50 then return jsonb_build_object('error', 'photo_import_service_limit'); end if;
  insert into public.recipe_photo_import_requests(user_id, household_id, tier, usage_month, created_at, expires_at)
    values(target_user_id, family_id, quota_tier, month_jst, at_time, at_time + interval '2 minutes') returning id into reservation_id;
  update public.recipe_photo_import_daily_totals set request_count = request_count + 1 where usage_day = usage_day_jst;
  return jsonb_build_object('reservationId', reservation_id, 'tier', quota_tier, 'limit', quota_limit,
    'remaining', quota_limit - used_count - 1);
end;
$$;

comment on table public.recipe_photo_import_requests is '無料は利用者ごと累計3回、有効な個人・家族契約は世帯ごと日本時間の暦月30回。プラン変更でも消費回数を保持する。';

-- 古い直接RPCからも個人契約の他人の作り方を更新できないようにする。
CREATE OR REPLACE FUNCTION public.save_recipe_step_customization(target_recipe_id uuid, morning_steps_text text, evening_steps_text text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_household_id uuid := public.current_household_id();
  source_recipe public.recipes%rowtype;
  customized_recipe_id uuid;
begin
  if not public.can_access_household_data() then raise exception 'family_access_required'; end if;
  if exists(select 1 from public.recipe_content_holds where recipe_id=target_recipe_id) then raise exception 'recipe_not_found'; end if;
  if target_household_id is null then
    raise exception 'authentication required';
  end if;

  select * into source_recipe
  from public.recipes
  where id = target_recipe_id
    and archived_at is null;

  if not found or (source_recipe.household_id is not null and source_recipe.household_id <> target_household_id) then
    raise exception 'recipe not found';
  end if;

  if source_recipe.household_id is null then
    select id into customized_recipe_id
    from public.recipes
    where household_id = target_household_id
      and archived_at is null
      and meta ->> 'step_customization' = 'true'
      and meta ->> 'source_recipe_id' = target_recipe_id::text
    limit 1;

    if customized_recipe_id is null then
      insert into public.recipes (
        household_id, name, category, servings_base, prep_minutes, cook_minutes,
        freezable, bento_ok, storage_note, tags, seasons, meta, image_url, protein_source
      ) values (
        target_household_id, source_recipe.name, source_recipe.category, source_recipe.servings_base,
        source_recipe.prep_minutes, source_recipe.cook_minutes, source_recipe.freezable,
        source_recipe.bento_ok, source_recipe.storage_note, source_recipe.tags, source_recipe.seasons,
        source_recipe.meta || jsonb_build_object(
          'step_customization', true,
          'source_recipe_id', source_recipe.id::text
        ),
        source_recipe.image_url, source_recipe.protein_source
      ) returning id into customized_recipe_id;

      insert into public.recipe_nutrition (
        recipe_id, energy_kcal, protein_g, fat_g, carbs_g,
        fiber_g, salt_g, vegetables_g, source
      )
      select customized_recipe_id, energy_kcal, protein_g, fat_g, carbs_g,
             fiber_g, salt_g, vegetables_g, source
      from public.recipe_nutrition
      where recipe_id = target_recipe_id;

      insert into public.recipe_ingredients (recipe_id, name, quantity, unit, category, position)
      select customized_recipe_id, name, quantity, unit, category, position
      from public.recipe_ingredients
      where recipe_id = target_recipe_id;

      insert into public.recipe_steps (recipe_id, phase, position, text, minutes)
      select customized_recipe_id, phase, position, text, minutes
      from public.recipe_steps
      where recipe_id = target_recipe_id
        and phase = 'seasoning';
    end if;

    update public.plan_entries
    set recipe_id = customized_recipe_id
    where household_id = target_household_id
      and recipe_id = target_recipe_id
      and date >= (timezone('Asia/Tokyo', now()))::date;
  else
    customized_recipe_id := target_recipe_id;
  end if;

  delete from public.recipe_steps
  where recipe_id = customized_recipe_id
    and phase in ('morning', 'evening');

  insert into public.recipe_steps (recipe_id, phase, position, text)
  select customized_recipe_id, 'morning', line.position::int - 1, trim(line.text)
  from regexp_split_to_table(coalesce(morning_steps_text, ''), E'\\r?\\n')
    with ordinality as line(text, position)
  where trim(line.text) <> '';

  insert into public.recipe_steps (recipe_id, phase, position, text)
  select customized_recipe_id, 'evening', line.position::int - 1, trim(line.text)
  from regexp_split_to_table(coalesce(evening_steps_text, ''), E'\\r?\\n')
    with ordinality as line(text, position)
  where trim(line.text) <> '';

  return customized_recipe_id;
end;
$function$;

-- 古い直接RPCからも個人契約の他人の作り方を更新できないようにする。
CREATE OR REPLACE FUNCTION public.reset_recipe_step_customization(target_recipe_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_household_id uuid := public.current_household_id();
  customized_recipe_id uuid;
begin
  if not public.can_access_household_data() then raise exception 'family_access_required'; end if;
  if exists(select 1 from public.recipe_content_holds where recipe_id=target_recipe_id) then raise exception 'recipe_not_found'; end if;
  if target_household_id is null then
    raise exception 'authentication required';
  end if;

  if not exists (
    select 1 from public.recipes
    where id = target_recipe_id
      and household_id is null
      and archived_at is null
  ) then
    raise exception 'official recipe not found';
  end if;

  select id into customized_recipe_id
  from public.recipes
  where household_id = target_household_id
    and archived_at is null
    and meta ->> 'step_customization' = 'true'
    and meta ->> 'source_recipe_id' = target_recipe_id::text
  limit 1;

  if customized_recipe_id is null then
    return false;
  end if;

  update public.plan_entries
  set recipe_id = target_recipe_id
  where household_id = target_household_id
    and recipe_id = customized_recipe_id
    and date >= (timezone('Asia/Tokyo', now()))::date;

  update public.recipes
  set archived_at = now()
  where id = customized_recipe_id
    and household_id = target_household_id;

  return true;
end;
$function$;

-- 招待・解除の反復で無料期間を取り直せないようにする。
create or replace function public.revoke_household_invite(invite_id_input uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  invitation public.household_invites%rowtype;
  member_profile public.profiles%rowtype;
  detached_household_id uuid;
begin
  if (select auth.uid()) is null or coalesce((select auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'registered account required';
  end if;
  if not public.can_access_household_data() then raise exception 'family_access_required'; end if;
  select * into invitation from public.household_invites
  where id = invite_id_input for update;
  if invitation.id is null or invitation.created_by is distinct from (select auth.uid())
    or invitation.household_id is distinct from (select public.current_household_id()) then
    raise exception 'invite not found';
  end if;
  if invitation.revoked_at is not null then return; end if;

  if invitation.accepted_by is not null then
    select * into member_profile from public.profiles where id = invitation.accepted_by for update;
    if member_profile.household_id = invitation.household_id then
      if member_profile.id = (select auth.uid()) then raise exception 'cannot remove yourself'; end if;
      -- 家族の献立や履歴を消さず、対象者だけを空の個人グループへ移す。
      insert into public.households (name) values (member_profile.display_name || 'さんの家')
        returning id into detached_household_id;
      -- 解除で作る空世帯は新規登録ではないため、元の体験期限をそのまま引き継ぐ。
      update public.household_free_trials fresh
      set started_at=original.started_at,expires_at=original.expires_at,sharing_enabled=original.sharing_enabled
      from public.household_free_trials original
      where fresh.household_id=detached_household_id and original.household_id=invitation.household_id;
      if not found then
        update public.household_free_trials set started_at=now()-interval '720 hours',expires_at=now(),sharing_enabled=false
        where household_id=detached_household_id;
      end if;
      insert into public.household_settings (household_id) values (detached_household_id);
      insert into public.household_subscriptions (household_id) values (detached_household_id);
      perform set_config('app.allow_household_transfer', 'on', true);
      update public.profiles set household_id = detached_household_id where id = member_profile.id;
      perform set_config('app.allow_household_transfer', 'off', true);
    end if;
  end if;
  update public.household_invites set revoked_at = now() where id = invitation.id;
end;
$$;

-- 参加日時を改変して代表権限を取得したり、停止中に世帯名を書き換えたりできないようにする。
-- 表示名変更は従来通り可能。所属変更は検証済みSECURITY DEFINER RPCだけが行う。
revoke update on public.profiles from authenticated;
grant update(display_name) on public.profiles to authenticated;
create policy subscription_household_update on public.households as restrictive for update to authenticated
  using ((select public.can_access_household_data())) with check ((select public.can_access_household_data()));
