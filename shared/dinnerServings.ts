import { getAdultEquivalent, getRecipeServings, type FamilySize } from "../src/lib/family/servings";

export type DinnerServingState = {
  defaultFamilySize: FamilySize;
  familySize: FamilySize;
  override: FamilySize | null;
  servings: number;
};

export function isDinnerFamilySize(value: unknown): value is FamilySize {
  if (!value || typeof value !== "object") return false;
  const size = value as Partial<FamilySize>;
  return Number.isInteger(size.adultCount) && Number.isInteger(size.childCount)
    && Number(size.adultCount) >= 1 && Number(size.adultCount) <= 10
    && Number(size.childCount) >= 0 && Number(size.childCount) <= 10;
}

export function resolveDinnerServingState(defaultFamilySize: FamilySize, override?: FamilySize | null): DinnerServingState {
  // 普段と同じ人数を選んだ場合は通常設定に戻し、換算方式だけが変わるのを防ぐ。
  const changed = override && isDinnerFamilySize(override)
    && (override.adultCount !== defaultFamilySize.adultCount || override.childCount !== defaultFamilySize.childCount)
    ? { ...override } : null;
  const familySize = changed ?? { ...defaultFamilySize };
  return {
    defaultFamilySize: { ...defaultFamilySize },
    familySize,
    override: changed,
    // 変更した日は子ども一人の増減も反映し、買う個数の切り上げは買い物側で行う。
    servings: changed ? Math.max(1, Number(getAdultEquivalent(familySize).toFixed(1))) : getRecipeServings(defaultFamilySize),
  };
}
