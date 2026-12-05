import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPublicRecipes } from "../mobile/src/publicRecipes";
import { emptyGuestState, readGuestState, writeGuestState } from "../mobile/src/guestStore";
const id = "20000000-0000-4000-8000-000000000091";
const recipe = { id: "published:" + id, name: "公開の自作", servings: 4, minutes: 60, custom: false, ingredients: ["材料"], steps: ["作り方"] };
afterEach(() => vi.unstubAllGlobals());
describe("iPhoneの追加公開メニュー", () => {
  it("全ページを認証情報なしで取得する", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ items: [recipe], next: id })).mockResolvedValueOnce(Response.json({ items: [], next: null }));
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    expect(await loadPublicRecipes("https://app.test", signal)).toEqual([recipe]);
    expect(fetcher).toHaveBeenLastCalledWith("https://app.test/api/mobile/v1/public-recipes?after=" + id, { signal, cache: "no-store", credentials: "omit" });
  });
  it("途中の障害を、途中までの成功として表示しない", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ items: [recipe], next: id })).mockResolvedValueOnce(new Response(null, { status: 503 })));
    await expect(loadPublicRecipes("https://app.test", new AbortController().signal)).rejects.toThrow("読み込めません");
  });
  it("家族用データや壊れた応答を公開料理として扱わない", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ items: [{ ...recipe, custom: true }], next: null })));
    await expect(loadPublicRecipes("https://app.test", new AbortController().signal)).rejects.toThrow("形式");
  });
  it("公開料理を入れた献立は既存の端末保存形式で再読込できる", () => {
    let raw: string | null = null;
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } };
    writeGuestState(storage, { ...emptyGuestState(), plans: { "2026-12-06": recipe } });
    expect(readGuestState(storage).plans["2026-12-06"]).toEqual(recipe);
  });
});
