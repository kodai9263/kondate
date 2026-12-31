import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractRecipeFromPhoto, validateRecipePhotoImage, validateRecipePhotoImages } from "@/lib/recipes/photoImport";

const image = `data:image/png;base64,${Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString("base64")}`;
const draft = {
  isRecipe: true, name: "にんじんのスープ", ingredients: "にんじん 1本\n水 300ml", steps: "にんじんを切る\n煮る",
  servings: 2, cookMinutes: 20, proteinSource: null, warnings: [],
};
const fetchMock = vi.fn();
function result(value: unknown = draft, status = "completed") {
  return Response.json({ status, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }] });
}

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "test-placeholder-not-a-secret");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockResolvedValue(result());
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("レシピ画像の入力検証", () => {
  it("PNG・JPEG・WebPのData URLを受け付ける", () => {
    expect(validateRecipePhotoImage(image)).toBe(image);
    for (const [type, bytes] of [["jpeg", Buffer.from([255,216,255,224])], ["webp", Buffer.from("RIFFxxxxWEBP")]] as const) {
      const data = `data:image/${type};base64,${bytes.toString("base64")}`;
      expect(validateRecipePhotoImage(data)).toBe(data);
    }
  });
  it("外部URL・SVG・偽MIME・壊れたbase64を拒否する", () => {
    for (const input of [null, {}, "https://localhost/private", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/jpeg;base64,aGVsbG8=", image + "x", "data:image/png;base64,abc="]) {
      expect(() => validateRecipePhotoImage(input)).toThrow("invalid_image");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("各画像が上限内でも、合計2MBを超えたら送信しない", () => {
    const bytes = Buffer.alloc(800 * 1024); bytes.set([255, 216, 255, 224]);
    const large = `data:image/jpeg;base64,${bytes.toString("base64")}`;
    expect(() => validateRecipePhotoImages([large, large])).not.toThrow();
    expect(() => validateRecipePhotoImages([large, large, large])).toThrow("image_too_large");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("2MBを超える画像はAPIへ送らない", async () => {
    const oversized = `data:image/png;base64,${Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64")}`;
    await expect(extractRecipeFromPhoto(oversized)).rejects.toMatchObject({ code: "image_too_large", status: 413 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("レシピ画像の読み取り", () => {
  it("固定モデル・1枚・出力上限・履歴保存無効で送り、下書きだけを返す", async () => {
    const value = await extractRecipeFromPhoto(image);
    expect(value).toMatchObject({ name: draft.name, ingredients: draft.ingredients, servings: 2 });
    expect(value).not.toHaveProperty("isRecipe");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(options.body);
    expect(body).toMatchObject({ model: "gpt-5.4-mini", max_output_tokens: 4096, store: false, service_tier: "default", reasoning: { effort: "none" } });
    expect(body.input[0].content).toHaveLength(2);
    expect(body.input[0].content[1]).toEqual({ type: "input_image", image_url: image, detail: "high" });
    expect(body.text.format.strict).toBe(true);
    expect(body).not.toHaveProperty("tools");
  });
  it.each([3, 10])("%i枚を順序通り1回のAPI呼び出しで送り、重複と別料理の混在の扱いを指示する", async count => {
    const jpeg = "data:image/jpeg;base64,/9j/AA==";
    const images = Array.from({ length: count }, (_, i) => i % 2 ? jpeg : image);
    await extractRecipeFromPhoto(images);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.input[0].content.filter((item: { type: string }) => item.type === "input_image").map((item: { image_url: string }) => item.image_url)).toEqual(images);
    expect(body.instructions).toContain("1〜10枚");
    expect(body.instructions).toContain("重複させず");
    expect(body.instructions).toContain("異なる料理のレシピが混ざっている場合はisRecipe=false");
  });
  it.each([
    ["半角数字とピリオド", "1. トマトを切る\n2. 卵を溶く\n3. 炒める"],
    ["全角数字とピリオド", "１． トマトを切る\n２． 卵を溶く\n３． 炒める"],
  ])("%sの連番を外して二重表示を防ぐ", async (_label, steps) => {
    fetchMock.mockResolvedValue(result({ ...draft, steps }));
    expect((await extractRecipeFromPhoto(image)).steps).toBe("トマトを切る\n卵を溶く\n炒める");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each(["1) 切る\n2) 混ぜる", "（1） 切る\n（2） 混ぜる", "① 切る\n② 混ぜる", "1、 切る\n2、 混ぜる"])("ピリオド以外の番号は曖昧なため保持する: %s", async steps => {
    fetchMock.mockResolvedValue(result({ ...draft, steps }));
    expect((await extractRecipeFromPhoto(image)).steps).toBe(steps);
  });
  it("番号だけを外し、材料・手順の小数、分数、温度と工程参照は保つ", async () => {
    const ingredients = "にんじん 1/2本\n塩 1.5g";
    fetchMock.mockResolvedValue(result({ ...draft, ingredients, steps: "1. 1.5cm幅に切り、1/2量を使う\n2. （1）を180℃で15分焼く" }));
    const value = await extractRecipeFromPhoto(image);
    expect(value.ingredients).toBe(ingredients);
    expect(value.steps).toBe("1.5cm幅に切り、1/2量を使う\n（1）を180℃で15分焼く");
  });
  it("行頭の小数・分数・単位付き数値を番号とみなさない", async () => {
    const steps = "1.5cm幅に切る\n1/2量を入れる\n2cm幅に切る\n１．５cm幅に切る";
    fetchMock.mockResolvedValue(result({ ...draft, steps }));
    expect((await extractRecipeFromPhoto(image)).steps).toBe(steps);
  });
  it.each(["（1）を加える\n（2）を混ぜる", "（1） を加える\n（2） を混ぜる", "① を加える\n② を混ぜる"])("行頭の工程参照を保持する: %s", async steps => {
    fetchMock.mockResolvedValue(result({ ...draft, steps }));
    expect((await extractRecipeFromPhoto(image)).steps).toBe(steps);
  });
  it.each(["2. 切る\n3. 混ぜる", "1. 切る\n3. 混ぜる", "1. 切る\n混ぜる", "1.   \n2. 混ぜる"])("連番と判断できない入力はそのまま返す: %s", async steps => {
    fetchMock.mockResolvedValue(result({ ...draft, steps }));
    expect((await extractRecipeFromPhoto(image)).steps).toBe(steps);
  });
  it("番号を外しても改行、空行、本文の順序と字下げを保つ", async () => {
    fetchMock.mockResolvedValue(result({ ...draft, steps: "1. 切る\r\n\r\n  2. 混ぜる" }));
    expect((await extractRecipeFromPhoto(image)).steps).toBe("切る\r\n\r\n  混ぜる");
  });
  it("不明の人数・時間や手順を推測で埋めず、確認事項を返す", async () => {
    fetchMock.mockResolvedValue(result({ ...draft, servings: null, cookMinutes: null, steps: "" }));
    const value = await extractRecipeFromPhoto(image);
    expect(value.servings).toBeNull();
    expect(value.cookMinutes).toBeNull();
    expect(value.steps).toBe("");
    expect(value.warnings).toEqual(expect.arrayContaining(["何人分かを確認して入力してください。", "全体の調理時間を確認して入力してください。", "作り方を読み取れませんでした。入力してください。"]));
  });
  it("料理写真だけ・全く読めない画像はレシピとして返さない", async () => {
    for (const value of [{ ...draft, isRecipe: false }, { ...draft, name: "", ingredients: "", steps: "" }]) {
      fetchMock.mockResolvedValue(result(value));
      await expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ code: "recipe_not_found", status: 422 });
    }
  });
  it("途中で切れた出力・不正な分量データ・余分な公開設定を拒否する", async () => {
    fetchMock.mockResolvedValue(result(draft, "incomplete"));
    await expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ code: "photo_import_failed" });
    for (const value of [{ ...draft, servings: 0 }, { ...draft, cookMinutes: 999 }, { ...draft, name: "a".repeat(81) }, { ...draft, visibility: "community" }]) {
      fetchMock.mockResolvedValue(result(value));
      await expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ code: "photo_import_failed" });
    }
  });
  it("モデルの拒否を読み取り失敗として扱う", async () => {
    fetchMock.mockResolvedValue(Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "refused" }] }] }));
    await expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ code: "recipe_not_found" });
  });
  it("APIキー未設定時には送信しない", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    await expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ code: "photo_import_unavailable", status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("プロバイダエラー本文を返さず、自動再試行しない", async () => {
    fetchMock.mockResolvedValue(new Response("private provider detail", { status: 500 }));
    await expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ message: "photo_import_failed", status: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue(new Response("private billing detail", { status: 429 }));
    await expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ message: "photo_import_limit", status: 429 });
  });
  it("長時間の応答は打ち切り、再試行しない", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const outcome = expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ code: "photo_import_timeout", status: 504 });
    await vi.advanceTimersByTimeAsync(45_000);
    await outcome;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("大きすぎる応答を拒否する", async () => {
    fetchMock.mockResolvedValue(new Response("x".repeat(256 * 1024 + 1)));
    await expect(extractRecipeFromPhoto(image)).rejects.toMatchObject({ code: "photo_import_failed" });
  });
});
