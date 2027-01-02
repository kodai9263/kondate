import { describe, expect, it } from "vitest";
import { buildTodayTaskBindings, mergeTodayPlan, type DailyPlanRow } from "@/lib/today/server";
import { officialRecipeDetails } from "./fixtures/legacy-standard/recipeDetails";
import type { PlanMeal } from "@/types/domain";

const fallbackToday: PlanMeal = {
  date: "2026-08-24",
  dayIndex: 1,
  dow: "月",
  breakfast: { name: "朝食", minutes: 10, tasks: ["朝食を作る"] },
  dinner: {
    dow: "月",
    dinner: "固定ローテーションの夕食",
    side: "固定ローテーションの副菜",
    fish: false,
    kids: true,
    prepMin: 5,
    cookMin: 15,
    morning: ["固定の仕込み"],
    evening: ["固定の手順"],
    seasonings: ["固定の調味料"],
  },
};

describe("mergeTodayPlan", () => {
  it("副菜なしで位置や本文が変わっても、主菜の元の工程IDとチェックを維持する", () => {
    const detail = officialRecipeDetails["tofu-mapo"];
    const row: DailyPlanRow = {
      plan_entry_id: "entry", meal_type: "dinner", recipe_name: "麻婆豆腐", prep_minutes: 0, cook_minutes: 35,
      side_mode: "none", meta: { side: "小松菜のナムル" },
      steps: [
        ...detail.ingredients.map((text, i) => ({ id: `ingredient-${i}`, phase: "seasoning" as const, text, checked: true })),
        ...detail.steps.map((text, i) => ({ id: `step-${i}`, phase: "evening" as const, text, checked: i === 7 })),
      ],
    };
    const today = mergeTodayPlan(fallbackToday, [row]);
    const bindings = buildTodayTaskBindings(today, [row]);
    expect(bindings.evening.every((task) => task.stepId && task.planEntryId === "entry")).toBe(true);
    expect(bindings.seasoning.every((task) => task.stepId && task.checked)).toBe(true);
    expect(bindings.evening.at(-1)).toMatchObject({ stepId: "step-7", checked: true });
    expect(bindings.evening.at(-1)?.text).toContain("長ねぎを加えて1分温め");
    expect(bindings.evening.some((task) => task.stepId === "step-2")).toBe(false);
  });

  it("当日の保存済み献立を今日画面へ反映する", () => {
    const rows: DailyPlanRow[] = [{
      plan_entry_id: "dinner-entry",
      meal_type: "dinner",
      recipe_name: "うなぎと夏野菜のちらし丼",
      prep_minutes: 0,
      cook_minutes: 25,
      meta: { side: "冬瓜のすまし汁", ingredients_text: "うなぎ 4枚\nきゅうり 2本" },
      steps: [
        { id: "seasoning", phase: "seasoning", text: "うなぎ 4枚", checked: false },
        { id: "seasoning-2", phase: "seasoning", text: "きゅうり 2本", checked: false },
        { id: "evening-1", phase: "evening", text: "冬瓜を薄切りにし、水・だしと中火で10分煮て、醤油と塩で味を整える", checked: false },
        { id: "evening-2", phase: "evening", text: "きゅうりを薄切りにして塩少々でもみ、卵は薄焼きにして細切りにする", checked: false },
        { id: "evening-3", phase: "evening", text: "うなぎを2cm幅に切り、たれをかけてふんわりラップで600W 2分温める", checked: false },
        { id: "evening-4", phase: "evening", text: "温かいごはんにすし酢を切るように混ぜ、きゅうり・卵・白ごまを混ぜる", checked: false },
        { id: "evening-5", phase: "evening", text: "うなぎとのりをのせ、冬瓜のすまし汁を添える", checked: false },
      ],
    }];

    expect(mergeTodayPlan(fallbackToday, rows)).toEqual({
      ...fallbackToday,
      dinner: {
        ...fallbackToday.dinner,
        dinner: "うなぎと夏野菜のちらし丼",
        side: "冬瓜のすまし汁",
        prepMin: 0,
        cookMin: 25,
        ingredientsScalable: false,
        hasSeparateSide: false,
        morning: [],
        evening: [
          "冬瓜を薄切りにし、水・だしと中火で10分煮て、醤油と塩で味を整える",
          "きゅうりを薄切りにして塩少々でもみ、卵は薄焼きにして細切りにする",
          "うなぎを2cm幅に切り、たれをかけてふんわりラップで600W 2分温める",
          "温かいごはんにすし酢を切るように混ぜ、きゅうり・卵・白ごまを混ぜる",
          "うなぎとのりをのせ、冬瓜のすまし汁を添える",
        ],
        seasonings: ["うなぎ 4枚", "きゅうり 2本"],
      },
    });
  });

  it("保存済み献立がない場合は固定ローテーションを維持する", () => {
    expect(mergeTodayPlan(fallbackToday, [])).toBe(fallbackToday);
  });

  it("材料情報がない献立に固定ローテーションの調味料を混ぜない", () => {
    const rows: DailyPlanRow[] = [{
      plan_entry_id: "dinner-entry",
      meal_type: "dinner",
      recipe_name: "豆腐たっぷり麻婆豆腐",
      prep_minutes: 0,
      cook_minutes: 20,
      meta: { side: "小松菜のナムル" },
      steps: [{ id: "evening", phase: "evening", text: "麻婆豆腐を作る", checked: false }],
    }];

    expect(mergeTodayPlan(fallbackToday, rows).dinner.seasonings).toEqual([]);
  });

  it("写真・自作レシピもDBの基準人数を使って換算可能にする", () => {
    const row: DailyPlanRow = { plan_entry_id: "dinner-entry", meal_type: "dinner", recipe_name: "そば",
      prep_minutes: 0, cook_minutes: 20, servings_base: 1, meta: { ingredients_text: "そば1玉\n水100cc" }, steps: [] };
    expect(mergeTodayPlan(fallbackToday, [row]).dinner).toMatchObject({ servingsBase: 1, ingredientsScalable: true });
    expect(mergeTodayPlan(fallbackToday, [{ ...row, meta: { ...row.meta, servings_base: 4 } }]).dinner.servingsBase).toBe(1);
  });

  it("基準人数がない別料理へ候補料理の人数を流用しない", () => {
    const fallback = { ...fallbackToday, dinner: { ...fallbackToday.dinner, servingsBase: 4, ingredientsScalable: true } };
    const row: DailyPlanRow = { plan_entry_id: "dinner-entry", meal_type: "dinner", recipe_name: "別の料理",
      prep_minutes: 0, cook_minutes: 20, meta: null, steps: [] };
    expect(mergeTodayPlan(fallback, [row]).dinner).toMatchObject({ servingsBase: undefined, ingredientsScalable: false });
  });

  it("自作副菜の名前と手順を今日画面へ反映する", () => {
    const rows: DailyPlanRow[] = [{
      plan_entry_id: "dinner-entry",
      meal_type: "dinner",
      recipe_name: "鮭の塩焼き",
      prep_minutes: 0,
      cook_minutes: 20,
      meta: { side: "具だくさん味噌汁" },
      steps: [{ id: "evening", phase: "evening", text: "鮭を焼く", checked: false }],
      side_mode: "custom",
      side_dish: {
        id: "20000000-0000-4000-8000-000000000001",
        name: "きゅうりの塩こんぶ和え",
        ingredients_text: "きゅうり 2本\n塩こんぶ 10g",
        steps_text: "きゅうりを薄切りにする\n塩こんぶと和える",
      },
    }];

    expect(mergeTodayPlan(fallbackToday, rows).dinner).toMatchObject({
      side: "きゅうりの塩こんぶ和え",
      sideSteps: ["きゅうりを薄切りにする", "塩こんぶと和える"],
    });
  });
});
