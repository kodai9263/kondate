import { beforeEach, describe, expect, it, vi } from "vitest";
import { recipeEditorFields } from "@/lib/recipes/editorSchema";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), user: { id: "photo-owner" } as { id: string } | null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: async () => ({
  auth: { getUser: async () => ({ data: { user: mocks.user } }) }, rpc: mocks.rpc,
}) }));
vi.mock("@/lib/recipes/privateImport", () => ({ fetchPrivateRecipe: vi.fn(), privateImportMessage: vi.fn(), privateRecipeUrl: vi.fn() }));
vi.mock("@/lib/mobile/request", async original => ({
  ...await original<typeof import("@/lib/mobile/request")>(),
  authorizeMobileRequest: async () => ({ supabase: { rpc: mocks.rpc } }),
}));
import { saveRecipe } from "@/app/app/recipes/new/actions";
import { POST } from "@/app/api/mobile/v1/recipes/editor/route";

const id = "20000000-0000-4000-8000-000000000111";
const requestId = "30000000-0000-4000-8000-000000000111";
const fields = { name: "写真の卵焼き", side: "", cookMinutes: 15, servings: 2,
  proteinSource: "egg", ingredients: "卵 2個", morning: "", steps: "加熱する" };
const source = { sourceUrl: "https://www.kikkoman.co.jp/homecook/search/recipe/00002478/", sourceServingsText: "2人分", importConfirmed: "yes" };
const form = (extra: Record<string, string> = {}) => {
  const value = new FormData();
  for (const [key, item] of Object.entries({ ...fields, id, requestId, ...extra })) value.set(key, String(item));
  return value;
};
const request = (value: unknown) => new Request("https://app.test/api/mobile/v1/recipes/editor", {
  method: "POST", headers: { Origin: "capacitor://localhost", "Content-Type": "application/json" },
  body: JSON.stringify({ id, requestId, revision: null, fields: value }),
});

beforeEach(() => { vi.clearAllMocks(); mocks.user = { id: "photo-owner" }; mocks.rpc.mockResolvedValue({ data: id, error: null }); });

describe("写真取り込みの来歴", () => {
  it("写真の来歴を許可し、手入力と確認済みURLも従来どおり受け付ける", () => {
    expect(recipeEditorFields.parse({ ...fields, importMethod: "photo" }).importMethod).toBe("photo");
    expect(recipeEditorFields.parse(fields)).not.toHaveProperty("importMethod");
    expect(recipeEditorFields.parse({ ...fields, ...source })).toMatchObject(source);
  });
  it.each(["manual", "", null, true])("任意の来歴値を許可しない: %s", importMethod => {
    expect(recipeEditorFields.safeParse({ ...fields, importMethod }).success).toBe(false);
  });
  it.each([source, { sourceServingsText: "2人分" }, { importConfirmed: "yes" }])("写真とURLの来歴を混在させない: %j", urlFields => {
    expect(recipeEditorFields.safeParse({ ...fields, importMethod: "photo", ...urlFields }).success).toBe(false);
  });
  it("Webの保存RPCへphotoを渡し、保存IDと既存の入力を維持する", async () => {
    expect(await saveRecipe(form({ importMethod: "photo" }))).toEqual({ ok: true, id });
    expect(mocks.rpc).toHaveBeenCalledWith("save_household_recipe_editor", {
      target_id: id, request_id: requestId, expected_revision: null, fields: { ...fields, importMethod: "photo" },
    });
  });
  it("Webで不正な来歴・URLとの混在を保存しない", async () => {
    for (const extra of [{ importMethod: "manual" }, { importMethod: "photo", ...source }]) {
      expect(await saveRecipe(form(extra))).toMatchObject({ ok: false, code: "invalid" });
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("モバイル保存でもphotoを落とさず渡す", async () => {
    expect((await POST(request({ ...fields, importMethod: "photo" }))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("save_household_recipe_editor", {
      target_id: id, request_id: requestId, expected_revision: null, fields: { ...fields, importMethod: "photo" },
    });
  });
  it("モバイルでも不正な来歴・URLとの混在を拒否する", async () => {
    for (const extra of [{ importMethod: "manual" }, { importMethod: "photo", ...source }]) {
      expect((await POST(request({ ...fields, ...extra }))).status).toBe(400);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
