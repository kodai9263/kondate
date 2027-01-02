import { breakfastForDate, type BreakfastVersion } from "@/lib/breakfast/settings";
import type { PlannedDinner } from "@/types/nutrition";
import { isDefaultSideIngredientLine, replaceSideIngredients, resolveDinnerIngredients } from "@/lib/nutrition/sideDish";
import { formatIngredientAmount, formatShoppingAmount, ingredientCategory, isShoppingStaple, normalizedQuantity, parseIngredientLine } from "./ingredients";
import { formatProducePurchaseAmount, purchaseIngredient } from "./purchaseIngredient";
import { shoppingDates } from "./period";

export type ShoppingContribution = { key: string; date: string; meal: string; menuName?: string; original: string; scale: number };
export type PlannedShoppingItem = { category: string; name: string; label: string; position: number; needsReview: boolean; contributions: ShoppingContribution[] };
export type PlannedShoppingGroup = { category: string; items: PlannedShoppingItem[] };

const categoryOrder = ["肉", "魚", "野菜・その他", "豆腐・卵・乳", "米・麺・パン", "冷凍・缶詰・乾物", "調味料(在庫確認)", "水・氷（調理用）"];

export function buildPlannedShopping({ start, end, dinners, breakfastVersions, servings, servingsByDate, purchasedContributionKeys, purchasedContributions }: {
  start: string; end?: string; dinners: PlannedDinner[]; breakfastVersions: BreakfastVersion[]; servings: number;
  servingsByDate?: Record<string, number>;
  purchasedContributionKeys?: Iterable<string>;
  purchasedContributions?: Iterable<ShoppingContribution>;
}) {
  const dates = shoppingDates(start, end);
  const byDate = new Map(dinners.map((day) => [day.date, day]));
  const entries = new Map<string, { name: string; unit: string; note: string; amount: number | null; contributions: ShoppingContribution[]; unscaled: boolean; estimated: boolean; approximate: boolean; estimatedProduce: boolean }>();
  const receipts = new Map<string, ShoppingContribution>();
  const purchasedKeys = new Set(purchasedContributionKeys ?? []);
  const purchasedQuantities = new Map<string, { total: number; remaining: number }>();
  for (const receipt of purchasedContributions ?? []) {
    const identity = purchasedQuantityIdentity(receipt);
    if (!identity || receipts.has(receipt.key)) continue;
    receipts.set(receipt.key, receipt);
    const total = (purchasedQuantities.get(identity)?.total ?? 0) + receipt.scale;
    purchasedQuantities.set(identity, { total, remaining: total });
  }
  const contributionOccurrences = new Map<string, number>();
  const warnings: string[] = [];
  const meals: Array<{ date: string; dinner: string | null; breakfast: string | null }> = [];
  function add(line: string, date: string, meal: string, scale: number, unscaled = false, menuName = meal) {
    for (const legacy of parseIngredientLine(line)) {
      let ingredient = legacy;
      if (isShoppingStaple(ingredient.name)) continue;
      let [amount, unit] = ingredient.amount === null ? [null, ""] : normalizedQuantity(ingredient.amount * scale, ingredient.unit);
      const contributionBase = JSON.stringify([date, meal, ingredient.original, ingredient.name, amount, unit, ingredient.note, scale, unscaled]);
      const occurrence = contributionOccurrences.get(contributionBase) ?? 0;
      contributionOccurrences.set(contributionBase, occurrence + 1);
      const fullKey = JSON.stringify([contributionBase, occurrence]);
      // キーだけを渡す従来の呼び出しは、今までどおり完全一致で除外する。
      if (purchasedKeys.has(fullKey) && !receipts.has(fullKey)) continue;
      const purchase = purchaseIngredient(legacy);
      ingredient = purchase;
      const identity = purchasedQuantityIdentity({ key: fullKey, date, meal, original: legacy.original, scale });
      const purchased = identity ? purchasedQuantities.get(identity) : undefined;
      let remainingScale = scale;
      if (ingredient.amount !== null && purchased) {
        // 同じ日・料理・元材料の購入量を充当し、増員した場合だけ不足分を残す。
        const used = Math.min(scale, purchased.remaining);
        purchased.remaining = Math.max(0, purchased.remaining - used);
        remainingScale = Math.max(0, scale - used);
        if (remainingScale < 1e-9) continue;
      } else if (receipts.has(fullKey)) continue;
      const contribution = { key: purchased && ingredient.amount !== null
        ? JSON.stringify([contributionBase, occurrence, "after", purchased.total]) : fullKey,
      date, meal, menuName, original: legacy.original, scale: remainingScale };
      [amount, unit] = ingredient.amount === null ? [null, ""] : [ingredient.amount * remainingScale, ingredient.unit];
      // 購入履歴の識別子は元の単位で維持し、集計時だけ1本約30cmの目安に換算する。
      const estimated = ingredient.name === "大根" && unit === "cm" && amount !== null;
      if (estimated) { amount = amount! / 30; unit = "本"; }
      const key = JSON.stringify([ingredient.name, unit, unscaled, amount === null ? ingredient.note : ""]);
      const existing = entries.get(key);
      if (existing) {
        if (amount !== null && existing.amount !== null) existing.amount += amount;
        existing.contributions.push(contribution);
        existing.estimated ||= estimated;
        existing.approximate ||= purchase.approximate;
        existing.estimatedProduce ||= purchase.estimatedProduce;
        existing.note = [...new Set([existing.note, ingredient.note].flatMap((note) => note.split("・")).filter(Boolean))].join("・");
      } else entries.set(key, { name: ingredient.name, unit, note: ingredient.note, amount, contributions: [contribution], unscaled, estimated, approximate: purchase.approximate, estimatedProduce: purchase.estimatedProduce });
    }
  }
  for (const date of dates) {
    const selectedServings = servingsByDate?.[date];
    const dinnerServings = typeof selectedServings === "number" && Number.isFinite(selectedServings) && selectedServings > 0
      ? selectedServings : servings;
    const plannedDinner = byDate.get(date);
    const dinner = plannedDinner?.skipped ? undefined : plannedDinner?.recipe;
    const dinnerIngredientsText = plannedDinner ? resolveDinnerIngredients(plannedDinner) : undefined;
    const breakfast = breakfastForDate(breakfastVersions, date);
    meals.push({ date, dinner: plannedDinner?.skipped ? "作らない日" : dinner?.name ?? null, breakfast: breakfast?.name ?? null });
    if (!dinner && !plannedDinner?.skipped) warnings.push(`${date}：夕食が未設定です。`);
    else if (dinner?.contentUnavailable) warnings.push(`${date}：${dinner.name}の材料は買い物リストに含まれていません。献立から主菜を選び直してください。`);
    else if (dinner && !dinnerIngredientsText?.trim()) warnings.push(`${date}：${dinner.name}の材料が未登録です。メニューで確認してください。`);
    else if (dinner && dinnerIngredientsText) {
      const base = dinner.servingsBase;
      const scalable = typeof base === "number" && Number.isFinite(base) && base > 0;
      if (!scalable) warnings.push(`${date}：${dinner.name}は基準人数が不明です。材料の数量を確認してください。`);
      const lines = dinnerIngredientsText.split(/\r?\n/).filter((line) => line.trim());
      const mainLineCount = plannedDinner?.sideMode === "custom"
        ? (replaceSideIngredients(dinner.ingredientsText, dinner.side, "none", null) ?? "").split(/\r?\n/).filter((line) => line.trim()).length
        : lines.length;
      const sideBase = plannedDinner?.sideMode === "custom" ? plannedDinner.sideDish?.servingsBase : undefined;
      const sideScalable = typeof sideBase === "number" && Number.isFinite(sideBase) && sideBase > 0;
      if (plannedDinner?.sideMode === "custom" && lines.length > mainLineCount && !sideScalable) {
        warnings.push(`${date}：副菜「${plannedDinner.sideDish?.name ?? "副菜"}」は基準人数が不明です。材料の数量を確認してください。`);
      }
      for (const [index, line] of lines.entries()) {
        const isSide = plannedDinner?.sideMode === "custom" ? index >= mainLineCount : isDefaultSideIngredientLine(line, dinner.side);
        const menuName = isSide ? (plannedDinner?.sideMode === "custom" ? plannedDinner.sideDish?.name : dinner.side) || dinner.name : dinner.name;
        const separateSide = plannedDinner?.sideMode === "custom" && isSide;
        const lineBase = separateSide ? sideBase : base;
        const lineScalable = separateSide ? sideScalable : scalable;
        add(line, date, dinner.name, lineScalable ? dinnerServings / lineBase! : 1, !lineScalable, menuName);
      }
    }
    if (breakfast) {
      if (!breakfast.shoppingItems.length) warnings.push(`${date}：朝食「${breakfast.name}」の買うものが未登録です。`);
      // 朝食の「買うもの」はご家庭で設定した1回分。数量があれば登場回数分を合算する。
      for (const line of breakfast.shoppingItems) add(line, date, `朝食：${breakfast.name}`, 1);
    }
  }
  const groups = new Map<string, PlannedShoppingItem[]>();
  const seasonings = new Map<string, PlannedShoppingItem>();
  const combined = new Map<string, { item: PlannedShoppingItem; names: string[]; quantities: string[] }>();
  for (const entry of entries.values()) {
    const category = ingredientCategory(entry.name);
    const items = groups.get(category) ?? [];
    const review = entry.amount === null || entry.unscaled;
    if (category === "調味料(在庫確認)") {
      // 在庫確認は名前だけでまとめ、分量や調理時の補足は元の材料記録に残す。
      const existing = seasonings.get(entry.name);
      if (existing) {
        existing.contributions.push(...entry.contributions);
        existing.needsReview ||= review;
      } else {
        const item = { category, name: entry.name, label: entry.name, position: items.length,
          needsReview: review, contributions: [...entry.contributions] };
        seasonings.set(entry.name, item);
        items.push(item);
        groups.set(category, items);
      }
      continue;
    }
    const count = new Set(entry.contributions.map((item) => `${item.date}:${item.meal}`)).size;
    const storedQuantity = entry.amount === null ? `${count}回分・数量確認` : `${formatIngredientAmount(entry.amount, entry.unit)}${entry.unscaled ? "・人数分を確認" : ""}`;
    // 鶏もも・むねは合計後に購入枚数へ切り上げる。重量は必要量の目安として残す。
    const chickenSheets = entry.amount !== null && entry.unit === "g" && /^(鶏もも肉|鶏むね肉)$/.test(entry.name);
    // 野菜も人数・日数・個数表記を合算してから切り上げ、余分な購入を避ける。
    const amountLabel = entry.estimatedProduce && entry.amount !== null
      ? formatProducePurchaseAmount(entry.name, entry.amount)
      : entry.estimated
      ? `約${Math.ceil(entry.amount! - 1e-9)}本（必要量約${formatIngredientAmount(entry.amount!, entry.unit)}・1本約30cm）`
      : chickenSheets
      ? `約${Math.ceil((entry.amount! - 1e-9) / 300)}枚（必要量${formatShoppingAmount(entry.amount!, entry.unit)}・1枚約300g）`
      : entry.amount === null ? `使う量を確認（${count}回分）` : `${entry.approximate ? "約" : ""}${formatShoppingAmount(entry.amount, entry.unit)}`;
    const quantity = `${amountLabel}${entry.amount !== null && entry.unscaled ? "（人数に合わせて調整）" : ""}`;

    const label = `${entry.name} ${quantity}${entry.note ? ` ${entry.note}` : ""}`;
    // nameはDBの識別にも使う。長文も省略せず、保存キーはサーバー側で付ける。
    const storedName = `${entry.name} ${storedQuantity}${entry.note ? ` ${entry.note}` : ""}`;
    const detail = label.slice(entry.name.length + 1);
    const existing = combined.get(entry.name);
    if (existing) {
      existing.names.push(storedName);
      existing.quantities.push(detail);
      existing.item.label = `${entry.name} ${existing.quantities.join(" ＋ ")}`;
      // 内訳を識別子に含め、同じ食材でも必要量が変われば古いチェックを適用しない。
      existing.item.name = JSON.stringify(["combined", entry.name, [...existing.names].sort()]);
      existing.item.needsReview ||= review;
      existing.item.contributions.push(...entry.contributions);
    } else {
      const item = { category, name: storedName, label, position: items.length, needsReview: review, contributions: [...entry.contributions] };
      combined.set(entry.name, { item, names: [storedName], quantities: [detail] });
      items.push(item);
      groups.set(category, items);
    }
  }
  return { groups: categoryOrder.filter((category) => groups.has(category)).map((category) => ({ category, items: groups.get(category)! })), warnings, meals };
}

/** 既存の保存キーを読み、人数に依存しない材料の識別子を取り出す。 */
function purchasedQuantityIdentity(contribution: ShoppingContribution): string | null {
  if (!Number.isFinite(contribution.scale) || contribution.scale <= 0) return null;
  try {
    const key: unknown = JSON.parse(contribution.key);
    if (!Array.isArray(key) || (key.length !== 2 && key.length !== 4)
      || typeof key[0] !== "string" || !Number.isSafeInteger(key[1]) || key[1] < 0
      || (key.length === 4 && (key[2] !== "after" || typeof key[3] !== "number" || !Number.isFinite(key[3]) || key[3] <= 0))) return null;
    const fields: unknown = JSON.parse(key[0]);
    if (!Array.isArray(fields) || fields.length !== 9
      || fields[0] !== contribution.date || fields[1] !== contribution.meal || fields[2] !== contribution.original
      || typeof fields[3] !== "string" || typeof fields[5] !== "string" || typeof fields[6] !== "string"
      || (fields[4] !== null && (typeof fields[4] !== "number" || !Number.isFinite(fields[4]) || fields[4] <= 0))
      || typeof fields[7] !== "number" || !Number.isFinite(fields[7]) || fields[7] <= 0
      || typeof fields[8] !== "boolean" || contribution.scale > fields[7] + 1e-9
      || (key.length === 2 && Math.abs(contribution.scale - fields[7]) > 1e-9)) return null;
    // 同じ材料の重複行は量を合計して充当する。単位や調理上の注記が違う行は混ぜない。
    return JSON.stringify([fields[0], fields[1], fields[2], fields[3], fields[5], fields[6], fields[8]]);
  } catch {
    return null;
  }
}
