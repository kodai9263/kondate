import { afterEach, expect, it, vi } from "vitest";
import { readPrivateRecipe } from "../mobile/src/RecipeImportControls";
const url = "https://www.kikkoman.co.jp/homecook/search/recipe/00002478/";
const recipe = { name: "肉じゃが", ingredients: "じゃがいも 2個", steps: "切る\n煮る", sourceUrl: url, sourceServings: 2, sourceServingsText: "2人分", cookMinutes: 25, proteinSource: "meat" };
afterEach(() => vi.unstubAllGlobals());
it("認証と選択URLを一度だけ送り、出典を含む料理を返す", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ version: 1, recipe })); vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  expect(await readPrivateRecipe(url, "test-session", signal)).toEqual(recipe);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/api/mobile/v1/recipes/import", expect.objectContaining({ headers: { Authorization: "Bearer test-session", "Content-Type": "application/json" }, body: JSON.stringify({ url }), signal }));
});
it("中止済みなら外部取得を開始しない", async () => {
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch); const abort = new AbortController(); abort.abort();
  await expect(readPrivateRecipe(url, "test-session", abort.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).not.toHaveBeenCalled();
});
it("認証・通信変更で中止した後の遅い結果を返さない", async () => {
  let reply!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { reply = resolve; })));
  const abort = new AbortController(); const result = readPrivateRecipe(url, "test-session", abort.signal);
  abort.abort(); reply(Response.json({ version: 1, recipe }));
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
});
it.each([[401, "ログインし直してください。"], [429, "10秒ほど待ってから再試行してください。"]])("HTTP %s の失敗を再送せず伝える", async (status, message) => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ error: "failed" }, { status })); vi.stubGlobal("fetch", fetch);
  await expect(readPrivateRecipe(url, "test-session", new AbortController().signal)).rejects.toThrow(message);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("契約と異なる結果を料理として適用しない", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ version: 2, recipe })));
  await expect(readPrivateRecipe(url, "test-session", new AbortController().signal)).rejects.toThrow("取り込み内容を確認できませんでした。");
});
