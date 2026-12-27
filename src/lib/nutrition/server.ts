import { heldRecipePlaceholder } from "@/lib/recipes/contentReview";
import { filterRecipesForAllergies } from "@/lib/family/allergies";
import { getCurrentHouseholdPreferences } from "@/lib/family/server";
import { officialNutritionRecipes } from "@/lib/nutrition/catalog";
import { databaseRecipeTime } from "@/lib/nutrition/cookingTime";
import { getMonthDateRange } from "@/lib/nutrition/month";
import { getSupabaseServer } from "@/lib/supabase/server";
import { restoreStandardSideMetadata } from "@/lib/nutrition/standardSideDishStorage";
import type { NutritionRecipe, ProteinSource, SideDish, SideSelection } from "@/types/nutrition";

type PlannerClient = Awaited<ReturnType<typeof getSupabaseServer>>;

export async function getHouseholdPlannerContext(year: number, month: number, strict = false, client?: PlannerClient, accessToken?: string) {
  const { firstDate, lastDate } = getMonthDateRange(year, month);
  const preferences = await getCurrentHouseholdPreferences(strict, client, accessToken);
  const supabase = client ?? await getSupabaseServer();
  const results = await Promise.all([
    supabase.from("recipes").select("id,name,cook_minutes,servings_base,image_url,protein_source,meta,recipe_nutrition(energy_kcal,protein_g,fat_g,carbs_g,fiber_g,salt_g,vegetables_g)").not("household_id", "is", null).neq("category", "breakfast").is("archived_at", null),
    supabase.from("recipes").select("id,name,cook_minutes,servings_base,image_url,protein_source,meta,recipe_nutrition(energy_kcal,protein_g,fat_g,carbs_g,fiber_g,salt_g,vegetables_g)").is("household_id", null).is("archived_at", null),
    supabase.from("meal_preferences").select("recipe_name,rating,updated_at").order("updated_at", { ascending: false }).limit(500),
    supabase.from("plan_entries").select("date,recipe_id,locked,side_mode,side_dish_id,status").eq("meal_type", "dinner").gte("date", firstDate).lte("date", lastDate),
    supabase.from("household_recipe_exclusions").select("recipe_key"),
    supabase.from("side_dishes").select("id,household_id,name,ingredients_text,steps_text").is("archived_at", null).order("created_at", { ascending: false }),
    supabase.from("recipe_content_holds").select("recipe_id,recipe_name"),
    supabase.from("recipe_publication_versions").select("public_recipe_id,source_recipe_id"),
  ]);
  if (strict && results.some((result) => result.error)) throw new Error("shopping_plan_unavailable");
  const [{ data: rows }, { data: officialRows }, { data: feedbackRows }, { data: savedRows }, { data: exclusions }, { data: sideDishRows }, { data: holdRows }, {data: ownVersions}] = results;
  const publicationSources = new Map((ownVersions ?? []).map(row => [row.public_recipe_id,row.source_recipe_id]));

  // 非表示にした自作料理は保存済み献立の表示にだけ使い、新しい候補から除く。
  const savedIds = [...new Set((savedRows ?? []).map(row => row.recipe_id))];
  const archivedResult = savedIds.length ? await supabase.from("recipes")
    .select("id,name,cook_minutes,servings_base,image_url,protein_source,meta,recipe_nutrition(energy_kcal,protein_g,fat_g,carbs_g,fiber_g,salt_g,vegetables_g)")
    .in("id",savedIds).not("archived_at","is",null).neq("category","breakfast") : {data:[],error:null};
  if (strict && archivedResult.error) throw new Error("shopping_plan_unavailable");
  const held = (holdRows ?? []).filter(row => savedIds.includes(row.recipe_id)).map(heldRecipePlaceholder);
  const archived = (archivedResult.data ?? []).flatMap(row => mapDatabaseRecipe(row as Record<string,unknown>,
    (row.meta as Record<string,unknown>)?.visibility === "community" ? "community" : "custom")).map(recipe => ({...recipe,archived:true}));

  const stepCustomizationIds = new Map<string, string>();
  const customizationRows = new Map<string, Record<string, unknown>>();
  const custom: NutritionRecipe[] = [];
  for (const row of rows ?? []) {
    const meta = row.meta && typeof row.meta === "object" ? row.meta as Record<string, unknown> : {};
    const sourceRecipeId = typeof meta.source_recipe_id === "string" ? meta.source_recipe_id : null;
    if (meta.step_customization === true && sourceRecipeId) {
      stepCustomizationIds.set(sourceRecipeId, row.id);
      customizationRows.set(row.id, row as Record<string, unknown>);
      continue;
    }
    custom.push(...mapCustomRecipe(row as Record<string, unknown>));
  }
  const officialIdsByKey = new Map<string, string>();
  const officialIdsByName = new Map<string, string>();
  for (const row of officialRows ?? []) {
    const meta = row.meta && typeof row.meta === "object" ? row.meta as Record<string, unknown> : {};
    if (meta.visibility === "community") continue;
    if (typeof meta.nutrition_catalog_id === "string") officialIdsByKey.set(meta.nutrition_catalog_id, row.id);
    officialIdsByName.set(row.name, row.id);
  }

  const excludedOfficialRecipeKeys = new Set((exclusions ?? []).map((row) => row.recipe_key));
  const official = officialNutritionRecipes.flatMap<NutritionRecipe>((recipe) => {
    if (excludedOfficialRecipeKeys.has(recipe.id)) return [];
    const databaseId = officialIdsByKey.get(recipe.id) ?? officialIdsByName.get(recipe.name);
    if (!databaseId) return [];
    const customizationId = stepCustomizationIds.get(databaseId);
    if (customizationId) {
      const customization = customizationRows.get(customizationId);
      const mapped = customization ? mapDatabaseRecipe(customization, "custom") : [];
      return mapped.map((item) => ({ ...item, totalMinutes: undefined, isCustom: false, detailIdentifier: recipe.id, seasonMonths: recipe.seasonMonths }));
    }
    return [{ ...recipe, id: databaseId, detailIdentifier: recipe.id, recipeIdentity:{catalogId:recipe.id} }];
  });
  const community = (officialRows ?? []).flatMap<NutritionRecipe>((row) => {
    const meta = row.meta && typeof row.meta === "object" ? row.meta as Record<string, unknown> : {};
    if (meta.visibility !== "community") return [];
    const exclusionKey = typeof meta.community_key === "string" ? meta.community_key : `community:${row.id}`;
    if (excludedOfficialRecipeKeys.has(exclusionKey)) return [];
    const customizationId = stepCustomizationIds.get(row.id);
    if (customizationId) {
      const customization = customizationRows.get(customizationId);
      return customization ? mapDatabaseRecipe(customization, "community").map((recipe) => ({ ...recipe, totalMinutes: undefined, detailIdentifier: row.id })) : [];
    }
    return mapDatabaseRecipe(row as Record<string, unknown>, "community").map(recipe => ({...recipe,
      recipeIdentity: {...recipe.recipeIdentity,sourceId:publicationSources.get(row.id) ?? undefined}}));
  });
  const filtered = filterRecipesForAllergies([...official, ...community, ...custom], preferences.allergies);
  const latestRatings = new Map<string, string>();
  for (const row of feedbackRows ?? []) {
    if (!latestRatings.has(row.recipe_name)) latestRatings.set(row.recipe_name, row.rating);
  }

  const preferenceAllowed = filtered.allowed.filter((recipe) => latestRatings.get(recipe.name) !== "avoid");
  const recipes = [...(preferenceAllowed.length > 0 ? preferenceAllowed : filtered.allowed), ...archived, ...held];
  const preferredRecipeIds = recipes.filter((recipe) => latestRatings.get(recipe.name) === "love").map((recipe) => recipe.id);
  const availableRecipeIds = new Set(recipes.map((recipe) => recipe.id));
  const initialSkippedDates = (savedRows ?? []).filter((row) => row.status === "skipped").map((row) => row.date);
  const initialRecipeIds: Record<string, string> = {};
  const initialLockedRecipeIds: Record<string, string> = {};
  const initialSideSelections: Record<string, SideSelection> = {};
  for (const row of savedRows ?? []) {
    if (!availableRecipeIds.has(row.recipe_id)) continue;
    initialRecipeIds[row.date] = row.recipe_id;
    if (row.locked) initialLockedRecipeIds[row.date] = row.recipe_id;
    if (row.side_mode === "none") initialSideSelections[row.date] = { mode: "none", sideDishId: null };
    if (row.side_mode === "custom" && row.side_dish_id) initialSideSelections[row.date] = { mode: "custom", sideDishId: row.side_dish_id };
  }

  const sideDishes: SideDish[] = (sideDishRows ?? []).map((row) => restoreStandardSideMetadata({
    id: row.id,
    name: row.name,
    ingredientsText: row.ingredients_text,
    steps: row.steps_text.split(/\r?\n/).map((step: string) => step.trim()).filter(Boolean),
  }, row.household_id));

  return {
    preferences,
    recipes,
    preferredRecipeIds,
    initialRecipeIds,
    initialLockedRecipeIds,
    initialSkippedDates,
    initialSideSelections,
    sideDishes,
    excludedRecipeCount: filtered.excluded.length,
    preferenceExcludedCount: filtered.allowed.length - recipes.length,
  };
}

function mapCustomRecipe(row: Record<string, unknown>): NutritionRecipe[] {
  return mapDatabaseRecipe(row, "custom");
}

function mapDatabaseRecipe(row: Record<string, unknown>, origin: "custom" | "community"): NutritionRecipe[] {
  const nutritionValue = Array.isArray(row.recipe_nutrition) ? row.recipe_nutrition[0] : row.recipe_nutrition;
  const nutrition = nutritionValue as Record<string, number>;
  const meta = row.meta && typeof row.meta === "object" ? row.meta as Record<string, unknown> : {};
  return [{
    id: String(row.id),
    recipeIdentity: {
      sourceId: typeof meta.source_recipe_id === "string" ? meta.source_recipe_id : undefined,
      catalogId: typeof meta.nutrition_catalog_id === "string" ? meta.nutrition_catalog_id : undefined,
      sourceUrl: typeof meta.source_url === "string" ? meta.source_url : undefined,
      stepsText: meta.step_customization !== true && typeof meta.steps_text === "string" ? meta.steps_text : undefined,
    },
    name: String(row.name),
    side: typeof meta.side === "string" ? meta.side : "わが家の副菜",
    ...databaseRecipeTime({ cook_minutes: Number(row.cook_minutes ?? 0), meta }),
    proteinSource: String(row.protein_source ?? "meat") as ProteinSource,
    imageUrl: typeof row.image_url === "string" ? row.image_url : "/images/family-dinner.png",
    nutrition: nutritionValue ? {
      energyKcal: Number(nutrition.energy_kcal),
      proteinG: Number(nutrition.protein_g),
      fatG: Number(nutrition.fat_g),
      carbsG: Number(nutrition.carbs_g),
      fiberG: Number(nutrition.fiber_g),
      saltG: Number(nutrition.salt_g),
      vegetablesG: Number(nutrition.vegetables_g),
    } : null,
    ingredientsText: typeof meta.ingredients_text === "string" ? meta.ingredients_text : undefined,
    servingsBase: typeof row.servings_base === "number" && row.servings_base > 0 ? row.servings_base
      : typeof meta.servings_base === "number" && meta.servings_base > 0 ? meta.servings_base : undefined,
    isCustom: origin === "custom",
    isCommunity: origin === "community",
  }];
}
