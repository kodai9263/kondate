import type { NutritionRecipe } from "@/types/nutrition";

/** 選択できる料理の中で、同じレシピの家庭版がある既存メニューだけを隠す。 */
export function preferHouseholdRecipes(recipes: NutritionRecipe[]): NutritionRecipe[] {
  const householdKeys = new Set(recipes.filter((recipe) => recipe.isCustom).flatMap(identityKeys));
  return recipes.filter((recipe) => recipe.isCustom || !identityKeys(recipe).some((key) => householdKeys.has(key)));
}

function identityKeys(recipe: NutritionRecipe): string[] {
  const keys = [`id:${recipe.id}`];
  const identity = recipe.recipeIdentity;
  if (identity?.sourceId?.trim()) keys.push(`id:${identity.sourceId.trim()}`);
  if (identity?.catalogId?.trim()) keys.push(`catalog:${identity.catalogId.trim()}`);
  if (identity?.sourceUrl) {
    try {
      const url = new URL(identity.sourceUrl);
      if (url.protocol === "https:" || url.protocol === "http:") {
        url.hash = "";
        keys.push(`url:${url.href}`);
      }
    } catch {
      // 不正なURLを共通の識別子にせず、他の情報で照合する。
    }
  }

  const name = normalizeText(recipe.name);
  const ingredients = normalizeText(recipe.ingredientsText ?? "");
  const steps = normalizeText(identity?.stepsText ?? recipe.eveningSteps?.join("\n") ?? "");
  const servings = recipe.servingsBase;
  // 名前だけ・材料だけの一致では、作り方の違う料理を隠さない。
  if (name && ingredients && steps && servings && Number.isFinite(servings) && servings > 0) {
    keys.push(`content:${JSON.stringify([name, normalizeText(recipe.side), ingredients, steps, servings])}`);
  }
  return keys;
}

function normalizeText(text: string): string {
  return text.normalize("NFC").split(/\r\n?|\n/).map((line) => line.trim().replace(/[\t \u3000]+/g, " ")).filter(Boolean).join("\n");
}
