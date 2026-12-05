import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const mocks = vi.hoisted(() => ({ owner: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/recipes/sourcePermissions.server", () => ({ requireRecipePermissionOwner: mocks.owner }));
vi.mock("@/app/admin/recipe-publications/actions", () => ({ changePublication: vi.fn() }));
import RecipePublicationsPage from "@/app/admin/recipe-publications/page";
const id = "20000000-0000-4000-8000-000000000091";
beforeEach(() => {
  mocks.owner.mockReset(); mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue({ data: { revision: "a".repeat(32), content: { name: "わが家の自作カレー", category: "main", servings: 4, minutes: 60, proteinSource: null, scalable: null, steps: [
    { phase: "seasoning", position: 0, text: "玉ねぎ 1個" }, { phase: "morning", position: 0, text: "野菜を切る" }, { phase: "evening", position: 0, text: "鍋で煮る" },
  ] } }, error: null });
  mocks.owner.mockResolvedValue({ householdId: "own-family", supabase: { rpc: mocks.rpc, from: (table: string) => {
    const chain = { select: () => chain, eq: () => chain, neq: () => chain, is: () => chain, order: () => chain,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: table === "recipes" ? [{ id, name: "わが家の自作カレー", meta: { private_note: "秘密のメモ" } }] : [{ source_recipe_id: id, public_recipe_id: "30000000-0000-4000-8000-000000000091", state: "published", version: 2 }], error: null }).then(resolve) };
    return chain;
  } } });
});
describe("自作メニュー公開管理画面", () => {
  it("公開前の材料・下準備・作り方と、明示確認・取消を表示する", async () => {
    const html = renderToStaticMarkup(await RecipePublicationsPage({ searchParams: Promise.resolve({ recipe: id }) }));
    for (const text of ["玉ねぎ 1個", "野菜を切る", "鍋で煮る", "公開を取り消す", "自分が作成したもの", "公開中"]) expect(html).toContain(text);
    expect(html).not.toContain("秘密のメモ");
    expect(html).toContain('type="checkbox"');
  });
  it("外部由来の料理には公開ボタンを表示しない", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "publication_not_original" } });
    const html = renderToStaticMarkup(await RecipePublicationsPage({ searchParams: Promise.resolve({ recipe: id }) }));
    expect(html).toContain("家族用のまま利用できます");
    expect(html).not.toContain('name="confirmed"');
    expect(html).toContain("公開を取り消す");
  });
  it("未選択では公開処理を呼ばず、一般ユーザーには画面を返さない", async () => {
    await RecipePublicationsPage({ searchParams: Promise.resolve({}) });
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.owner.mockRejectedValueOnce(new Error("not found"));
    await expect(RecipePublicationsPage({ searchParams: Promise.resolve({ recipe: id }) })).rejects.toThrow("not found");
  });
});
