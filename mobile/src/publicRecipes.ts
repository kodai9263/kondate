import { isGuestRecipe, type GuestRecipe } from "./guestStore";

export async function loadPublicRecipes(apiBase: string, signal: AbortSignal): Promise<GuestRecipe[]> {
  const result: GuestRecipe[] = [];
  const cursors = new Set<string>();
  let after: string | null = null;
  do {
    const response = await fetch(`${apiBase}/api/mobile/v1/public-recipes${after ? `?after=${encodeURIComponent(after)}` : ""}`, { signal, cache: "no-store", credentials: "omit" });
    if (!response.ok) throw new Error("公開メニューを読み込めませんでした。");
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("items" in body) || !("next" in body)
      || !Array.isArray(body.items) || !body.items.every(item => isGuestRecipe(item) && item.custom === false && /^published:[a-f0-9-]{36}$/.test(item.id))
      || !(body.next === null || typeof body.next === "string" && /^[a-f0-9-]{36}$/.test(body.next))) throw new Error("公開メニューの形式を確認できませんでした。");
    result.push(...body.items);
    after = body.next;
    if (after) {
      if (cursors.has(after) || cursors.size >= 100) throw new Error("公開メニューを読み込み直してください。");
      cursors.add(after);
    }
  } while (after);
  return [...new Map(result.map(recipe => [recipe.id, recipe])).values()];
}
