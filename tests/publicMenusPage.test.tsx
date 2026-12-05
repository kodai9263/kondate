import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const mocks = vi.hoisted(() => ({ configured: false, result: { data: [] as unknown[], error: null as unknown } }));
vi.mock("@/lib/supabase/server", () => ({ isSupabaseConfigured: () => mocks.configured, getSupabaseServer: async () => {
  const query = { select: () => query, is: () => query, contains: async () => mocks.result };
  return { from: () => query };
} }));
import PublicMenusPage from "@/app/menus/page";
import { officialNutritionRecipes } from "@/lib/nutrition/catalog";
import { isDinnerCandidate } from "@/lib/nutrition/cookingTime";

describe("登録不要の公開メニュー", () => {
  it("公開した自作料理は40分を超えても表示し、取得失敗を空一覧にしない", async () => {
    mocks.configured = true;
    mocks.result = { data: [{ id: "original", name: "自作の煮込み", cook_minutes: 90, meta: { total_minutes: 90 } }], error: null };
    try {
      const html = renderToStaticMarkup(await PublicMenusPage({ searchParams: Promise.resolve({}) }));
      expect(html).toContain("自作の煮込み"); expect(html).toContain("/menus/community/original");
      mocks.result.error = { message: "offline" };
      await expect(PublicMenusPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("取得できません");
    } finally { mocks.configured = false; mocks.result = { data: [], error: null }; }
  });
  it("カタログの順序にかかわらず40分以内の料理をすべて表示する", async () => {
    const page = await PublicMenusPage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(page);
    const expected = officialNutritionRecipes.filter((recipe) => isDinnerCandidate(recipe));
    for (const recipe of expected) expect(html).toContain(`/menus/official/${recipe.id}`);
    expect((html.match(/href="\/menus\/official\//g) ?? [])).toHaveLength(expected.length);
  });
  it("検索で料理を絞り、結果ゼロも案内する", async () => {
    const page = await PublicMenusPage({ searchParams: Promise.resolve({ q: "肉豆腐" }) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("/menus/official/quick-nikudofu");
    expect(html).not.toContain("/menus/official/salmon");
    const empty = renderToStaticMarkup(await PublicMenusPage({ searchParams: Promise.resolve({ q: "存在しない検証料理名" }) }));
    expect(empty).toContain("料理が見つかりませんでした");
  });
});
