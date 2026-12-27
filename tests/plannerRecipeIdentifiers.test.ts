import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ versions:[] as Record<string,unknown>[], holds: [] as Record<string, unknown>[], rows: [] as Record<string, unknown>[], official: [] as Record<string, unknown>[], archived: [] as Record<string, unknown>[], saved: [] as Record<string, unknown>[] }));
vi.mock("@/lib/family/server", () => ({ getCurrentHouseholdPreferences: async () => ({ allergies: [] }) }));
vi.mock("@/lib/nutrition/catalog", () => ({ officialNutritionRecipes: [{ id: "karaage", name: "鶏のから揚げ", side: "キャベツ", cookMinutes: 30, proteinSource: "meat", nutrition: {} }] }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: async () => ({
  from: (table: string) => {
    let publicRows = false; let archivedRows = false;
    const query = {
      select: () => query, in: () => query, not: (column: string) => { if(column === "archived_at") archivedRows=true; return query; }, neq: () => query, eq: () => query,
      is: (column: string, value: unknown) => { if (column === "household_id" && value === null) publicRows = true; return query; },
      order: () => query, limit: () => query, gte: () => query, lte: () => query,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: table === "recipes" ? archivedRows ? mock.archived : publicRows ? mock.official : mock.rows : table === "plan_entries" ? mock.saved : table === "recipe_content_holds" ? mock.holds : table === "recipe_publication_versions" ? mock.versions : [], error: null }).then(resolve),
    };
    return query;
  },
}) }));

import { getHouseholdPlannerContext } from "@/lib/nutrition/server";

const row = (id: string, name: string, meta: Record<string, unknown> = {}) => ({ id, name, meta, cook_minutes: 30, protein_source: "meat", recipe_nutrition: {} });
beforeEach(() => { mock.versions=[]; mock.holds = []; mock.rows = []; mock.saved=[]; mock.archived=[]; mock.official = [row("official-db-id", "鶏のから揚げ", { nutrition_catalog_id: "karaage" })]; });

describe("献立の保存用IDと作り方の識別子", () => {
  it("公式料理は保存用DB IDを維持し、詳細にはカタログのキーを使う", async () => {
    const { recipes } = await getHouseholdPlannerContext(2026, 10);
    expect(recipes[0]).toMatchObject({ id: "official-db-id", detailIdentifier: "karaage" });
  });

  it("公式料理の工程をアレンジしても同じ公式詳細を開く", async () => {
    mock.rows = [row("customized-id", "鶏のから揚げ", { step_customization: true, source_recipe_id: "official-db-id" })];
    const { recipes } = await getHouseholdPlannerContext(2026, 10);
    expect(recipes[0]).toMatchObject({ id: "customized-id", detailIdentifier: "karaage", isCustom: false });
  });

  it("みんなの料理のアレンジは元料理の詳細識別子を引き継ぐ", async () => {
    mock.official.push(row("community-id", "みんなの煮物", { visibility: "community" }));
    mock.rows = [row("community-customized-id", "みんなの煮物", { step_customization: true, source_recipe_id: "community-id" })];
    const { recipes } = await getHouseholdPlannerContext(2026, 10);
    expect(recipes.find((recipe) => recipe.isCommunity)).toMatchObject({ id: "community-customized-id", detailIdentifier: "community-id" });
  });

  it("自作料理は自身のDB IDをそのまま利用できる", async () => {
    mock.rows = [row("custom-id", "わが家の煮物")];
    const { recipes } = await getHouseholdPlannerContext(2026, 10);
    expect(recipes.find((recipe) => recipe.isCustom)).toMatchObject({ id: "custom-id" });
  });
});

it("栄養未登録の自作料理も献立に選べる", async () => {
  mock.rows = [{ ...row("unknown-nutrition", "わが家の炒め物"), recipe_nutrition: [] }];
  const { recipes } = await getHouseholdPlannerContext(2026, 10);
  expect(recipes.find(recipe => recipe.id === "unknown-nutrition")).toMatchObject({ nutrition: null, isCustom: true });
});

it("非表示でも保存済みの日付の料理を維持する", async()=>{mock.saved=[{date:'2026-10-01',recipe_id:'archived',locked:false}];mock.archived=[row('archived','保存済みの料理')];const context=await getHouseholdPlannerContext(2026,10);expect(context.initialRecipeIds['2026-10-01']).toBe('archived');expect(context.recipes.find(r=>r.id==='archived')?.archived).toBe(true);});

it("本文を配信しない料理の予定も、別の主菜へ変わらない", async () => {
  mock.saved = [{ date: "2026-11-08", recipe_id: "held-id", locked: true, status: "planned" }];
  mock.holds = [{ recipe_id: "held-id", recipe_name: "保存した料理" }];
  const context = await getHouseholdPlannerContext(2026, 11);
  expect(context.initialRecipeIds["2026-11-08"]).toBe("held-id");
  expect(context.initialLockedRecipeIds["2026-11-08"]).toBe("held-id");
  expect(context.recipes.find(r => r.id === "held-id")).toMatchObject({ contentUnavailable: true, archived: true, ingredientsText: "", nutrition: null });
});


it("公開版を保存済みの献立に残しながら、選択候補ではわが家だけにする",async()=>{
  mock.rows=[row("own","わが家の料理")];mock.official=[row("published","わが家の料理",{visibility:"community"})];mock.versions=[{source_recipe_id:"own",public_recipe_id:"published"}];
  mock.saved=[{date:"2026-12-27",recipe_id:"published",locked:true}];
  const context=await getHouseholdPlannerContext(2026,12);
  const {rankAlternativeRecipes}=await import("@/lib/nutrition/planner");
  const currentRecipe={...context.recipes[0],id:"current"};
  expect(rankAlternativeRecipes({currentRecipe,recipes:context.recipes,month:12,manualSelection:true}).map(r=>r.id)).toEqual(["own"]);
  expect(context.initialRecipeIds["2026-12-27"]).toBe("published");
});
it("公開停止した料理も保存済み献立では共有レシピとして復元する",async()=>{
  mock.saved=[{date:"2026-12-27",recipe_id:"withdrawn",locked:true}];mock.archived=[row("withdrawn","保存済みの公開版",{visibility:"community"})];
  const context=await getHouseholdPlannerContext(2026,12);
  expect(context.recipes.find(r=>r.id==="withdrawn")).toMatchObject({isCommunity:true,isCustom:false,archived:true});
  expect(context.initialRecipeIds["2026-12-27"]).toBe("withdrawn");
});
