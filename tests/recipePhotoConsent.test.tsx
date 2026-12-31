import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecipePhotoImportForm as RecipePhotoImport } from "../shared/RecipePhotoImport";
import { requestRecipePhotoConsent } from "../shared/recipePhotoConsent";

const values = new Map<string, string>();
const confirm = vi.fn<() => boolean>();
const getItem = vi.fn((key: string) => values.get(key) ?? null);
const setItem = vi.fn((key: string, value: string) => { values.set(key, value); });

beforeEach(() => {
  values.clear();
  confirm.mockReset().mockReturnValue(false);
  getItem.mockReset().mockImplementation(key => values.get(key) ?? null);
  setItem.mockReset().mockImplementation((key, value) => { values.set(key, value); });
  vi.stubGlobal("window", { confirm, localStorage: { getItem, setItem } });
});
afterEach(() => vi.unstubAllGlobals());

describe("写真の外部送信への初回同意", () => {
  it("拒否すると許可せず、同意を記録せず、次回も説明する", () => {
    expect(requestRecipePhotoConsent("user-a")).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
    expect(requestRecipePhotoConsent("user-a")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("選んだ画像をOpenAIへ送信"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("今後、この端末で写真を読み取る際もOpenAIへ送信"));
  });

  it("明示同意を保存し、同じアカウントの次回は確認を省く", () => {
    confirm.mockReturnValue(true);
    expect(requestRecipePhotoConsent("user-a")).toBe(true);
    expect(values.size).toBe(1);
    confirm.mockReturnValue(false);
    expect(requestRecipePhotoConsent("user-a")).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it("別のアカウントへ同意を引き継がない", () => {
    confirm.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(requestRecipePhotoConsent("user-a")).toBe(true);
    expect(requestRecipePhotoConsent("user-b")).toBe(false);
    expect(requestRecipePhotoConsent("user-a")).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("古い版や不正な保存値は同意として扱わない", () => {
    values.set("kondate:recipe-photo-consent:v0:user-a", "openai-image-reading");
    values.set("kondate:recipe-photo-consent:v1:user-a", "false");
    expect(requestRecipePhotoConsent("user-a")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("端末データが消されたら再び確認する", () => {
    confirm.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(requestRecipePhotoConsent("user-a")).toBe(true);
    values.clear();
    expect(requestRecipePhotoConsent("user-a")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("保存領域へのアクセス自体が拒否されても同意なしでは許可しない", () => {
    vi.stubGlobal("window", { confirm, get localStorage() { throw new Error("storage blocked"); } });
    expect(requestRecipePhotoConsent("user-a")).toBe(false);
    confirm.mockReturnValueOnce(true);
    expect(requestRecipePhotoConsent("user-a")).toBe(true);
    expect(requestRecipePhotoConsent("user-a")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(3);
  });

  it("同意を保存できない場合は今回だけ許可し、次回も確認する", () => {
    setItem.mockImplementation(() => { throw new Error("quota exceeded"); });
    confirm.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(requestRecipePhotoConsent("user-a")).toBe(true);
    expect(requestRecipePhotoConsent("user-a")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("利用者を特定できない場合やサーバー上では許可しない", () => {
    expect(requestRecipePhotoConsent(null)).toBe(false);
    expect(requestRecipePhotoConsent("")).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    vi.stubGlobal("window", undefined);
    expect(requestRecipePhotoConsent("user-a")).toBe(false);
  });

  it("通常画面に送信の注意書きを出さず、初期表示で同意を求めない", () => {
    const html = renderToStaticMarkup(<RecipePhotoImport endpoint="/photo" userId="user-a" onBusyChange={() => {}} onApply={() => true} />);
    expect(html).not.toContain("OpenAI");
    expect(html).not.toContain("個人情報");
    expect(html).not.toContain("-privacy");
    expect(html).toContain("保存前に確認・修正できます");
    expect(html).toContain("最大10枚");
    expect(html).toContain("まとめて読み取った写真は1回分です");
    expect(confirm).not.toHaveBeenCalled();
  });
});
