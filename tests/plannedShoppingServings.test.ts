import { describe, expect, it } from "vitest";
import type { BreakfastVersion } from "@/lib/breakfast/settings";
import { buildPlannedShopping, type ShoppingContribution } from "@/lib/shopping/build";
import { shoppingCompletionItem } from "@/lib/shopping/completion";
import type { PlannedDinner } from "@/types/nutrition";
import { officialNutritionRecipes } from "./fixtures/legacy-standard/catalog";

const date = "2026-09-19";
const dinner = (ingredientsText = "豚肉 400g", name = "夕食", targetDate = date): PlannedDinner => ({
  date: targetDate, locked: false,
  recipe: { ...officialNutritionRecipes[0], name, ingredientsText, servingsBase: 4, isCustom: true },
});
const build = (servings: number, purchasedContributions: ShoppingContribution[] = [], dinners = [dinner()]) =>
  buildPlannedShopping({ start: date, end: date, dinners, breakfastVersions: [], servings: 4,
    servingsByDate: { [date]: servings }, purchasedContributions });
const items = (result: ReturnType<typeof build>) => result.groups.flatMap((group) => group.items);
const labels = (result: ReturnType<typeof build>) => items(result).map((item) => item.label);
const bought = (result: ReturnType<typeof build>) => items(result).flatMap((item) => shoppingCompletionItem(item).contributions);

describe("日別人数の買い物計算", () => {
  it("指定した日の夕食だけを小数人前で計算し、普段の人数と朝食の一回分は維持する", () => {
    const breakfast: BreakfastVersion = {
      revision: "one", effective_date: "2026-01-01", rotation_start: "2026-01-01", legacy_rotation: false,
      enabled: true, items: [{ id: "breakfast", name: "朝食", sourceKey: null, tasks: [], minutes: null, shoppingItems: ["卵 2個"] }],
    };
    const result = buildPlannedShopping({ start: date, end: "2026-09-20", dinners: [dinner(), dinner("豚肉 400g", "夕食", "2026-09-20")],
      breakfastVersions: [breakfast], servings: 4, servingsByDate: { [date]: 3.2 } });
    expect(labels(result)).toEqual(["豚肉 720g", "卵 4個"]);
    expect(items(result)[0].contributions.map(({ date: day, scale }) => [day, scale])).toEqual([[date, 0.8], ["2026-09-20", 1]]);
  });

  it("主菜と別追加の副菜はそれぞれの基準人数で換算する", () => {
    const main = { ...dinner(), sideMode: "custom" as const,
      sideDish: { id: "side", name: "冷ややっこ", ingredientsText: "豆腐 1丁", steps: [], servingsBase: 2 } };
    expect(labels(build(3.2, [], [main]))).toEqual(["豚肉 320g", "豆腐 1.6丁"]);
  });

  it("別追加の副菜の基準人数が不明なら主菜倍率を流用しない", () => {
    const main = { ...dinner(), sideMode: "custom" as const,
      sideDish: { id: "side", name: "冷ややっこ", ingredientsText: "豆腐 1丁", steps: [] } };
    const result = build(2, [], [main]);
    expect(labels(result)).toEqual(["豚肉 200g", "豆腐 1丁（人数に合わせて調整）"]);
    expect(result.warnings).toContain(`${date}：副菜「冷ややっこ」は基準人数が不明です。材料の数量を確認してください。`);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])("不正な日別人数 %s では通常人数を使う", (value) => {
    expect(labels(build(value))).toEqual(["豚肉 400g"]);
  });
});

describe("人数変更後の購入済み量の充当", () => {
  it("4人分を購入済みなら2人分へ減らしても材料を復活させない", () => {
    const receipts = bought(build(4));
    expect(labels(build(2, receipts))).toEqual([]);
    expect(labels(build(4, receipts))).toEqual([]);
  });

  it("4人分を購入済みで5人へ増やしたときは不足する1人分だけを残す", () => {
    const receipts = bought(build(4));
    const remaining = build(5, receipts);
    expect(labels(remaining)).toEqual(["豚肉 100g"]);
    expect(bought(remaining)[0].scale).toBe(0.25);
    expect(bought(remaining)[0].key).not.toBe(receipts[0].key);
  });

  it("同量の追加購入を繰り返しても区別し、その合計量まで再表示しない", () => {
    const first = bought(build(4));
    const second = bought(build(5, first));
    const third = bought(build(6, [...first, ...second]));
    expect(second[0].scale).toBe(0.25);
    expect(third[0].scale).toBe(0.25);
    expect(third[0].key).not.toBe(second[0].key);
    const all = [...first, ...second, ...third];
    expect(labels(build(6, all))).toEqual([]);
    expect(labels(build(3.2, all))).toEqual([]);
    expect(labels(build(7, all))).toEqual(["豚肉 100g"]);
    // 直前の購入を取り消すと、その購入分だけが再び必要になる。
    expect(labels(build(6, [...first, ...second]))).toEqual(["豚肉 100g"]);
  });

  it("完全に同じ材料が複数行あっても、買った一行分を二重充当しない", () => {
    const dinners = [dinner("豚肉 400g\n豚肉 400g")];
    const first = bought(build(4, [], dinners));
    expect(first).toHaveLength(2);
    expect(first[0].key).not.toBe(first[1].key);
    expect(labels(build(4, [first[0]], dinners))).toEqual(["豚肉 400g"]);
    expect(labels(build(5, first, dinners))).toEqual(["豚肉 200g"]);
    const addition = bought(build(5, first, dinners));
    expect(labels(build(5, [...first, ...addition], dinners))).toEqual([]);
  });

  it("主菜と副菜に同じ材料があっても各基準人数の合計で不足量を求める", () => {
    const main = { ...dinner("卵 2個"), sideMode: "custom" as const,
      sideDish: { id: "side", name: "卵スープ", ingredientsText: "卵 2個", steps: [], servingsBase: 2 } };
    const receipts = bought(build(4, [], [main]));
    expect(labels(build(4, [], [main]))).toEqual(["卵 6個"]);
    expect(labels(build(2, receipts, [main]))).toEqual([]);
    expect(labels(build(6, receipts, [main]))).toEqual(["卵 3個"]);
  });

  it("元の材料量や料理名を変えたとき、別日の同じ材料には購入済み量を流用しない", () => {
    const receipts = bought(build(4));
    expect(labels(build(5, receipts, [dinner("豚肉 500g")]))).toEqual(["豚肉 625g"]);
    expect(labels(build(5, receipts, [dinner("豚肉 400g", "別の夕食")]))).toEqual(["豚肉 500g"]);
    const next = buildPlannedShopping({ start: "2026-09-20", end: "2026-09-20", dinners: [dinner("豚肉 400g", "夕食", "2026-09-20")],
      breakfastVersions: [], servings: 4, purchasedContributions: receipts });
    expect(labels(next)).toEqual(["豚肉 400g"]);
  });

  it("数量不明の材料は不足量を推測せず、人数変更時は確認対象として表示する", () => {
    const dinners = [dinner("長ねぎ 適量")];
    const receipts = bought(build(4, [], dinners));
    expect(labels(build(4, receipts, dinners))).toEqual([]);
    const changed = build(5, receipts, dinners);
    expect(labels(changed)).toEqual(["長ねぎ 使う量を確認（1回分） 適量"]);
    expect(items(changed)[0].needsReview).toBe(true);
  });

  it("購入時に改善された解析で数量を判定できる材料にも倍率差分を適用する", () => {
    const dinners = [dinner("牛乳 400cc")];
    const receipts = bought(build(4, [], dinners));
    expect(labels(build(5, receipts, dinners))).toEqual(["牛乳 100ml"]);
  });

  it("同じ履歴の重複とキーだけの互換入力を二重に差し引かない", () => {
    const receipts = bought(build(4));
    const result = buildPlannedShopping({ start: date, end: date, dinners: [dinner()], breakfastVersions: [], servings: 6,
      purchasedContributions: [...receipts, ...receipts], purchasedContributionKeys: receipts.map(({ key }) => key) });
    expect(labels(result)).toEqual(["豚肉 200g"]);
  });

  it("解析できない過去のキーや不正な倍率から不足量を推測しない", () => {
    const receipt = bought(build(4))[0];
    const result = build(5, [{ ...receipt, key: "old-unknown-key" }, { ...receipt, scale: Number.NaN }]);
    expect(labels(result)).toEqual(["豚肉 500g"]);
    expect(labels(build(4, [{ ...receipt, scale: Number.NaN }]))).toEqual(["豚肉 400g"]);
    expect(labels(build(4, [{ ...receipt, original: "別の材料" }]))).toEqual(["豚肉 400g"]);
    expect(labels(build(5, [{ ...receipt, scale: 100 }]))).toEqual(["豚肉 500g"]);
  });
});
