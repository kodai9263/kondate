import { describe, expect, it } from "vitest";
import { buildPlannedShopping } from "@/lib/shopping/build";
import { formatShoppingAmount, ingredientCategory, isShoppingStaple, normalizedQuantity, parseIngredientLine } from "@/lib/shopping/ingredients";
import { officialNutritionRecipes } from "@/lib/nutrition/catalog";

const day = (ingredientsText: string, date = "2026-12-31") => ({ date, locked: false,
  recipe: { ...officialNutritionRecipes[0], name: "テスト献立", isCustom: true, servingsBase: 4, ingredientsText } });
const build = (text: string, servings = 4, purchasedContributionKeys: string[] = []) => buildPlannedShopping({
  start: "2026-12-31", end: "2026-12-31", dinners: [day(text)], breakfastVersions: [], servings, purchasedContributionKeys,
});
const rows = (result: ReturnType<typeof build>) => result.groups.flatMap(group => group.items);
const labels = (result: ReturnType<typeof build>) => rows(result).map(item => item.label);

describe("買い物用の野菜の個数と常備品の除外", () => {
  it("重量を個数・本数の目安にし、端数を切り上げる", () => {
    expect(labels(build("玉ねぎ 300g\nじゃがいも 0.5kg\nにんじん 200g"))).toEqual([
      "玉ねぎ 約2個（1個約200g）", "じゃがいも 約4個（1個約150g）", "にんじん 約2本（1本約150g）",
    ]);
  });
  it("人数・日数・表記ゆれ・個数を合計したあとだけ切り上げる", () => {
    const result = buildPlannedShopping({ start: "2026-12-31", end: "2027-01-01", servings: 2, breakfastVersions: [],
      dinners: [day("玉葱 100g\nたまねぎ 100g\n玉ねぎ 1個"), day("玉ねぎ 200g", "2027-01-01")] });
    expect(labels(result)).toEqual(["玉ねぎ 約2個（1個約200g）"]);
    expect(rows(result)[0].contributions).toHaveLength(4);
  });
  it("明記された個数を目安重量より優先する", () => {
    expect(labels(build("じゃがいも 200g（1個）\nじゃがいも 1個（200g）\n玉ねぎ 100g（1個）"))).toEqual([
      "じゃがいも 約2個", "玉ねぎ 約1個",
    ]);
  });
  it("加工品・数量不明・範囲は推測しない", () => {
    const result = build("冷凍じゃがいも 300g\n玉ねぎ（冷凍） 200g\nじゃがいも 適量\nにんじん 100〜200g");
    expect(labels(result)).toEqual(expect.arrayContaining([
      "冷凍じゃがいも 300g", "玉ねぎ（冷凍） 200g", "じゃがいも 使う量を確認（1回分） 適量", "にんじん 使う量を確認（1回分） 100〜200g",
    ]));
  });
  it("旧形式の購入済み履歴を保ち、残量だけを個数へ換算する", () => {
    const text = "玉ねぎ 300g\n玉ねぎ 100g";
    const ingredient = parseIngredientLine(text)[0];
    const [amount, unit] = normalizedQuantity(ingredient.amount!, ingredient.unit);
    const oldKey = JSON.stringify([JSON.stringify(["2026-12-31", "テスト献立", ingredient.original,
      ingredient.name, amount, unit, ingredient.note, 1, false]), 0]);
    expect(rows(build(text))[0].contributions[0].key).toBe(oldKey);
    expect(labels(build(text, 4, [oldKey]))).toEqual(["玉ねぎ 約1個（1個約200g）"]);
    expect(rows(build(text, 4, rows(build(text))[0].contributions.map(item => item.key)))).toEqual([]);
  });
  it("材料原文を変えず、数量変更は購入チェックの識別子に反映する", () => {
    const dinner = day("玉ねぎ 201g");
    const result = buildPlannedShopping({ start: dinner.date, end: dinner.date, dinners: [dinner], servings: 4, breakfastVersions: [] });
    expect(dinner.recipe.ingredientsText).toBe("玉ねぎ 201g");
    expect(rows(result)[0].contributions[0].original).toBe("玉ねぎ 201g");
    expect(rows(build("玉ねぎ 201g"))[0].name).not.toBe(rows(build("玉ねぎ 220g"))[0].name);
  });
  it.each(["水", "水（調理用）", "お湯", "熱湯", "冷水", "水 ひたひた", "米", "お米", "白米", "無洗米", "玄米", "もち米", "ごはん（炊飯後）", "温かいご飯", "ごはん 茶碗2杯"])("%sは自動追加から除く", name => {
    expect(isShoppingStaple(name)).toBe(true);
  });
  it.each(["水菜", "水煮大豆", "米粉", "米酢", "米油", "パックごはん", "ミネラルウォーター", "米 または オートミール", "水 または 牛乳"])("%sは残す", name => {
    expect(isShoppingStaple(name)).toBe(false);
  });
  it("公式レシピにごはんを補完せず、明記された米・水も除く", () => {
    const dinner = { ...day("米 2合\nご飯 400g\n水 500ml\n米粉 100g"),
      recipe: { ...day("").recipe, isCustom: false, ingredientsText: "米 2合\nご飯 400g\n水 500ml\n米粉 100g" } };
    expect(labels(buildPlannedShopping({ start: dinner.date, end: dinner.date, dinners: [dinner], servings: 4, breakfastVersions: [] }))).toEqual(["米粉 100g"]);
  });
});


describe("買い物表示を読みやすくする", () => {
  it("よく使う野菜の表記をそろえ、購入本数・個数を示す", () => {
    expect(labels(build("とまと 300g\nナス 200g\n胡瓜 150g\nぴーまん 100g"))).toEqual([
      "トマト 約2個（1個約150g）", "なす 約3本（1本約80g）", "きゅうり 約2本（1本約100g）", "ピーマン 約3個（1個約35g）",
    ]);
  });
  it("レシピに明記された束・袋・丁を使い、重量しかない分は推測しない", () => {
    expect(labels(build("小松菜 2束（400g）\nほうれん草 1袋（200g）\nしめじ 1パック（150g）\n木綿豆腐 2丁（600g）\n小松菜 200g"))).toEqual([
      "小松菜 2束 ＋ 200g", "ほうれん草 1袋", "しめじ 1パック", "木綿豆腐 2丁",
    ]);
  });
  it("大きな重量と体積だけ単位を切り替え、元の必要量を小さく丸めない", () => {
    expect(formatShoppingAmount(999, "g")).toBe("999g");
    expect(formatShoppingAmount(1500, "g")).toBe("1.5kg");
    expect(formatShoppingAmount(1001, "g")).toBe("1.001kg");
    expect(formatShoppingAmount(1000, "ml")).toBe("1L");
    expect(formatShoppingAmount(1250, "ml")).toBe("1.25L");
    const item = rows(build("豚こま肉 1500g"))[0];
    expect(item.label).toBe("豚こま肉 1.5kg");
    expect(item.name).toBe("豚こま肉 1500g");
  });
  it("使う量が不明な場合は確認内容を伝え、従来の識別子を維持する", () => {
    const item = rows(build("果物 適量"))[0];
    expect(item.label).toBe("果物 使う量を確認（1回分） 適量");
    expect(item.name).toBe("果物 1回分・数量確認 適量");
    expect(item.needsReview).toBe(true);
  });
  it("飲料や市販ソースの必要量を隠さず、通常の調味料は在庫確認に残す", () => {
    const result = build("ミネラルウォーター 1000ml\n市販ミートソース 520g\nカレールー 100g\n中濃ソース 大さじ2");
    expect(labels(result)).toEqual(expect.arrayContaining(["ミネラルウォーター 1L", "市販ミートソース 520g", "カレールー", "中濃ソース"]));
    expect(ingredientCategory("ミネラルウォーター")).not.toBe("調味料(在庫確認)");
    expect(ingredientCategory("市販ミートソース")).toBe("冷凍・缶詰・乾物");
  });
});
