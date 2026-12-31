import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareRecipePhotos, parseRecipePhotoResponse, readRecipePhoto, recipePhotoDimensions, recipePhotoWarnings, validateRecipePhotoFile } from "../shared/recipePhotoClient";

const draft = { name: "豆腐の炒め物", ingredients: "豆腐 1丁", steps: "豆腐を炒める", servings: null, cookMinutes: null, proteinSource: null, warnings: ["人数を確認してください。"] };
afterEach(() => vi.unstubAllGlobals());

describe("写真取り込みの端末処理", () => {
  it("スクショとHEICを受け付け、空ファイル・画像以外・12MB超を送らない", () => {
    expect(() => validateRecipePhotoFile({ type: "image/png", name: "スクショ.png", size: 2000 })).not.toThrow();
    expect(() => validateRecipePhotoFile({ type: "image/heic", name: "photo.heic", size: 2000 })).not.toThrow();
    expect(() => validateRecipePhotoFile({ type: "", name: "photo.HEIC", size: 2000 })).not.toThrow();
    for (const file of [{ type: "image/png", name: "empty.png", size: 0 }, { type: "image/svg+xml", name: "image.svg", size: 2000 }, { type: "image/png", name: "large.png", size: 12 * 1024 * 1024 + 1 }]) expect(() => validateRecipePhotoFile(file)).toThrow();
  });

  it("縦横の写真を1600px以内に保ち、小さい画像は拡大しない", () => {
    expect(recipePhotoDimensions(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(recipePhotoDimensions(1170, 2532)).toEqual({ width: 739, height: 1600 });
    expect(recipePhotoDimensions(320, 640)).toEqual({ width: 320, height: 640 });
    expect(() => recipePhotoDimensions(0, 640)).toThrow();
  });

  it("読めない項目のnullを維持し、不正な結果をフォームへ渡さない", () => {
    expect(parseRecipePhotoResponse({ version: 1, draft })).toEqual(draft);
    for (const value of [null, { version: 2, draft }, { version: 1, draft: { ...draft, name: "長".repeat(81) } }, { version: 1, draft: { ...draft, servings: 0 } }, { version: 1, draft: { ...draft, proteinSource: "unknown" } }, { version: 1, draft: { ...draft, warnings: "not-an-array" } }]) expect(() => parseRecipePhotoResponse(value)).toThrow();
  });

  it("サーバーからの確認事項を優先し、不明項目の案内を重複させない", () => {
    const warnings = ["何人分かを確認して入力してください。", "全体の調理時間を確認して入力してください。", "主なたんぱく源を選んでください。"];
    expect(recipePhotoWarnings({ ...draft, warnings: [...warnings, warnings[0]] })).toEqual(warnings);
    expect(recipePhotoWarnings({ ...draft, warnings: ["人数が不明です。"] })).toEqual(["人数が不明です。", warnings[1], warnings[2]]);
    expect(recipePhotoWarnings({ ...draft, servings: 2, cookMinutes: 20, proteinSource: "soy", warnings: [] })).toEqual([]);
  });

  it("Webでは同一サイトの認証を使い、モバイルだけBearerを送る", async () => {
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ version: 1, draft })));
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await expect(readRecipePhoto("/api/recipes/photo-import", "data:image/jpeg;base64,image", signal)).resolves.toEqual(draft);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: "same-origin", headers: { "Content-Type": "application/json" } });
    expect(fetcher.mock.calls[0][1].headers).not.toHaveProperty("Authorization");
    await readRecipePhoto("https://app.test/api/mobile/v1/recipes/photo-import", "data:image/jpeg;base64,image", signal, "test-access-token");
    expect(fetcher.mock.calls[1][1]).toMatchObject({ credentials: "omit", headers: { Authorization: "Bearer test-access-token" } });
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ image: "data:image/jpeg;base64,image" });
  });

  it("空配列と11枚以上は画像処理前に拒否する", async () => {
    const photo = new File(["image"], "recipe.png", { type: "image/png" });
    await expect(prepareRecipePhotos([], new AbortController().signal)).rejects.toThrow("1〜10枚");
    await expect(prepareRecipePhotos(Array.from({ length: 11 }, () => photo), new AbortController().signal)).rejects.toThrow("1〜10枚");
  });

  it("容量超過時だけ再圧縮して合計2MB以内に収め、途中中止時は次の画像を処理しない", async () => {
    const toDataURL = vi.fn().mockImplementation((_type: string, quality: number) => "data:image/jpeg;base64," + "A".repeat(quality > 0.6 ? 1_000_000 : 800_000));
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    let decodes = 0;
    vi.stubGlobal("Image", class {
      naturalWidth = 1600; naturalHeight = 1200;
      onload: (() => void) | null = null; onerror: (() => void) | null = null;
      set src(value: string) { if (value) { decodes++; queueMicrotask(() => this.onload?.()); } }
    });
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL }) });
    const photo = new File(["image"], "recipe.png", { type: "image/png" });
    try {
      const images = await prepareRecipePhotos([photo, photo, photo], new AbortController().signal);
      expect(images).toHaveLength(3);
      expect(images.reduce((total, image) => total + Math.ceil(image.split(",")[1].length * 3 / 4), 0)).toBeLessThanOrEqual(2 * 1024 * 1024);
      expect(toDataURL.mock.calls.filter(([type]) => type === "image/jpeg")).toHaveLength(12);
      expect(decodes).toBe(6);
      const abort = new AbortController();
      toDataURL.mockImplementation(() => { abort.abort(); return "data:image/jpeg;base64,AAAA"; });
      await expect(prepareRecipePhotos([photo, photo], abort.signal)).rejects.toMatchObject({ name: "AbortError" });
      expect(decodes).toBe(7);
    } finally { revoke.mockRestore(); create.mockRestore(); }
  });

  it("10枚で大小の画像が混在しても、合計が収まれば大きい画像の画質を落とさない", async () => {
    let current = 0;
    const canvases: { width: number; height: number }[] = [];
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    const toDataURL = vi.fn((type: string) => `data:${type};base64,` + "A".repeat(type === "image/png" ? 1_600_000 : current === 1 ? 800_000 : 100_000));
    vi.stubGlobal("Image", class {
      naturalWidth = 1600; naturalHeight = 1200;
      onload: (() => void) | null = null; onerror: (() => void) | null = null;
      set src(value: string) { if (value) { current++; queueMicrotask(() => this.onload?.()); } }
    });
    vi.stubGlobal("document", { createElement: () => {
      const canvas = { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL };
      canvases.push(canvas); return canvas;
    } });
    try {
      const files = Array.from({ length: 10 }, (_, i) => new File(["image"], `${i}.png`, { type: "image/png" }));
      const images = await prepareRecipePhotos(files, new AbortController().signal);
      expect(images).toHaveLength(10);
      expect(current).toBe(10);
      expect(images[0].length).toBeGreaterThan(images[9].length);
      expect(toDataURL.mock.calls.filter(([type]) => type === "image/jpeg")).toHaveLength(10);
      expect(revoke).toHaveBeenCalledTimes(10);
      expect(canvases.every(canvas => canvas.width === 0 && canvas.height === 0)).toBe(true);
      expect(new TextEncoder().encode(JSON.stringify({ images })).length).toBeLessThan(3 * 1024 * 1024);
    } finally { revoke.mockRestore(); create.mockRestore(); }
  });

  it("小さなPNGを優先し、10枚でも文字をJPEGへ再圧縮しない", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    const toDataURL = vi.fn((type: string) => `data:${type};base64,` + "A".repeat(type === "image/png" ? 100_000 : 400_000));
    vi.stubGlobal("Image", class {
      naturalWidth = 750; naturalHeight = 1334;
      onload: (() => void) | null = null; onerror: (() => void) | null = null;
      set src(value: string) { if (value) queueMicrotask(() => this.onload?.()); }
    });
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL }) });
    try {
      const file = new File(["image"], "screen.png", { type: "image/png" });
      const images = await prepareRecipePhotos(Array.from({ length: 10 }, () => file), new AbortController().signal);
      expect(images).toHaveLength(10);
      expect(images.every(image => image.startsWith("data:image/png;base64,"))).toBe(true);
      toDataURL.mockImplementation((type: string) => `data:${type};base64,` + "A".repeat(400_000));
      await expect(prepareRecipePhotos(Array.from({ length: 10 }, () => file), new AbortController().signal)).rejects.toThrow("レシピの部分だけ切り取った写真");
    } finally { revoke.mockRestore(); create.mockRestore(); }
  });

  it("複数画像を選択順に1リクエストで送信する", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ version: 1, draft }));
    vi.stubGlobal("fetch", fetcher);
    const images = ["first", "second", "third"];
    await readRecipePhoto("/photo", images, new AbortController().signal);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ images });
  });

  it.each([
    ["photo_import_free_limit", "有料の個人・家族プラン"],
    ["photo_import_paid_required", "無料体験には含まれません"],
    ["photo_import_monthly_limit", "翌月1日"],
    ["photo_import_service_limit", "利用回数は消費していません"],
  ])("上限の種類を区別する: %s", async (code, expected) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: code }, { status: 429 })));
    await expect(readRecipePhoto("/api/recipes/photo-import", "image", new AbortController().signal)).rejects.toThrow(expected);
  });

  it("利用上限は明示して自動再試行せず、取り込み中止後は送信しない", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ error: "photo_import_limit" }, { status: 429 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(readRecipePhoto("/api/recipes/photo-import", "image", new AbortController().signal)).rejects.toThrow("利用上限");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const controller = new AbortController(); controller.abort();
    await expect(readRecipePhoto("/api/recipes/photo-import", "image", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
