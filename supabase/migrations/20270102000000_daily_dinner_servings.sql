-- 普段の家族人数と献立の保存から独立させ、変更がある日の夕食だけを記録する。
create table public.household_dinner_servings (
  household_id uuid not null references public.households(id) on delete cascade,
  date date not null,
  adult_count integer not null check (adult_count between 1 and 10),
  child_count integer not null check (child_count between 0 and 10),
  updated_at timestamptz not null default now(),
  primary key (household_id, date)
);

alter table public.household_dinner_servings enable row level security;
revoke all on table public.household_dinner_servings from public, anon, authenticated;
grant select on table public.household_dinner_servings to authenticated;
create policy "dinner servings household readable"
  on public.household_dinner_servings for select to authenticated
  using (household_id = (select public.current_household_id())
    and (select public.can_access_household_data()));

create function public.save_today_dinner_servings(target_date date, adults integer, children integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  household uuid := public.current_household_id();
  settings public.household_settings;
  selected_size jsonb := null;
begin
  if auth.uid() is null or household is null then raise exception 'authentication_required'; end if;
  if not coalesce(kondate_private.has_planning_access(household), false) then raise exception 'paid_plan_required'; end if;
  if target_date is distinct from (clock_timestamp() at time zone 'Asia/Tokyo')::date then raise exception 'dinner_date_changed'; end if;
  if not (adults is null and children is null) and
    (adults is null or children is null or adults not between 1 and 10 or children not between 0 and 10)
    then raise exception 'invalid_dinner_servings'; end if;

  select * into settings from public.household_settings where household_id = household for share;
  if not found then raise exception 'dinner_servings_unavailable'; end if;
  -- 同じ人数を選んだ場合も通常設定へ戻す。普段の人数そのものは変更しない。
  if adults is null or (adults = settings.adult_count and children = settings.child_count) then
    delete from public.household_dinner_servings where household_id = household and date = target_date;
  else
    insert into public.household_dinner_servings(household_id, date, adult_count, child_count)
      values(household, target_date, adults, children)
      on conflict (household_id, date) do update set
        adult_count = excluded.adult_count, child_count = excluded.child_count, updated_at = now();
    selected_size := jsonb_build_object('adultCount', adults, 'childCount', children);
  end if;
  -- 設定や日別人数の行ロック待ちで日付をまたいだ場合も、今回の書き込みを取り消す。
  if target_date is distinct from (clock_timestamp() at time zone 'Asia/Tokyo')::date then raise exception 'dinner_date_changed'; end if;
  return jsonb_build_object('defaultFamilySize',
    jsonb_build_object('adultCount', settings.adult_count, 'childCount', settings.child_count),
    'override', selected_size);
end;
$$;

revoke all on function public.save_today_dinner_servings(date, integer, integer) from public, anon;
grant execute on function public.save_today_dinner_servings(date, integer, integer) to authenticated;

comment on table public.household_dinner_servings is '通常の家族設定と異なる日の夕食人数。翌日や朝食には適用しない';

-- 写真・自作レシピも、メタ情報の版に依存せず登録済みの基準人数で換算する。
-- 既存列の順序は維持し、末尾にレシピの基準人数だけを追加する。
create or replace view public.v_daily_plan
with (security_invoker = true)
as
select pe.id as plan_entry_id,
       pe.household_id,
       pe.date,
       pe.meal_type,
       pe.status,
       pe.servings,
       pe.side_mode,
       case when pe.side_mode = 'custom' then jsonb_build_object(
         'id', sd.id,
         'name', sd.name,
         'ingredients_text', sd.ingredients_text,
         'steps_text', sd.steps_text
       ) else null end as side_dish,
       r.id as recipe_id,
       r.name as recipe_name,
       r.category,
       r.prep_minutes,
       r.cook_minutes,
       r.tags,
       r.meta,
       coalesce(
         jsonb_agg(
           jsonb_build_object(
             'id', rs.id,
             'phase', rs.phase,
             'position', rs.position,
             'text', rs.text,
             'checked', coalesce(ts.checked, false)
           )
           order by rs.phase, rs.position
         ) filter (where rs.id is not null),
         '[]'::jsonb
       ) as steps,
       r.servings_base
from public.plan_entries pe
join public.recipes r on r.id = pe.recipe_id
left join public.side_dishes sd
  on sd.id = pe.side_dish_id
 and sd.household_id = pe.household_id
 and sd.archived_at is null
left join public.recipe_steps rs on rs.recipe_id = r.id
left join public.task_states ts on ts.plan_entry_id = pe.id and ts.step_id = rs.id
group by pe.id, r.id, sd.id;
