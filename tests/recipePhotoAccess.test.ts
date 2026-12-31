import { afterEach, describe, expect, it, vi } from "vitest";
import { loadRecipePhotoAccess } from "../shared/recipePhotoAccess";

afterEach(() => vi.unstubAllGlobals());
describe("写真を選ぶ前の契約確認", () => {
  it.each([true, false])("許可 %s をサーバーの応答どおり扱う", async allowed => {
    const fetch = vi.fn(async () => Response.json({ version: 1, canImport: allowed }));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    expect(await loadRecipePhotoAccess("/photo", signal, "test-token")).toBe(allowed);
    expect(fetch).toHaveBeenCalledWith("/photo", { method: "GET", cache: "no-store", signal, headers: { Authorization: "Bearer test-token" } });
  });
  it.each([{}, { version: 1, canImport: "true" }, { version: 2, canImport: true }, null])("不正応答は許可に変換しない: %j", async data => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(data)));
    await expect(loadRecipePhotoAccess("/photo", new AbortController().signal)).rejects.toThrow("利用条件を確認できません");
  });
  it.each([401, 403, 500])("HTTP %sでは写真選択を許可しない", async status => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ canImport: true }, { status })));
    await expect(loadRecipePhotoAccess("/photo", new AbortController().signal)).rejects.toThrow();
  });
});
