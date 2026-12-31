import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServer: vi.fn(), getAdmin: vi.fn(), getUser: vi.fn(), profile: vi.fn(), subscription: vi.fn(), firstMember: vi.fn(),
  from: vi.fn(), userRpc: vi.fn(), adminRpc: vi.fn(), mobileAuth: vi.fn(), mobileContext: vi.fn(), extract: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: mocks.getServer }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: mocks.getAdmin }));
vi.mock("@/lib/mobile/request", async original => ({ ...await original<typeof import("@/lib/mobile/request")>(), authorizeMobileRequest: mocks.mobileAuth }));
vi.mock("@/lib/mobile/context", () => ({ getMobileContext: mocks.mobileContext }));
vi.mock("@/lib/recipes/photoImport", async original => ({ ...await original<typeof import("@/lib/recipes/photoImport")>(), extractRecipeFromPhoto: mocks.extract }));

import { GET as webGet, POST as webPost, OPTIONS as webOptions } from "@/app/api/recipes/photo-import/route";
import { GET as mobileGet, POST as mobilePost, OPTIONS as mobileOptions } from "@/app/api/mobile/v1/recipes/photo-import/route";
import { PhotoImportError } from "@/lib/recipes/photoImport";

const userId = "10000000-0000-4000-8000-000000000071";
const householdId = "20000000-0000-4000-8000-000000000071";
const reservationId = "40000000-0000-4000-8000-000000000071";
const reservation = { reservationId, tier: "family", limit: 30, remaining: 29 };
const photo = "data:image/jpeg;base64,/9j/AA==";
const draft = { name: "卵焼き", ingredients: "卵 2個", steps: "焼く", servings: 2, cookMinutes: null, proteinSource: "egg", warnings: ["調理時間を確認してください。"] };
const mobileClient = {};

function request(kind: "web" | "mobile", body: unknown = { image: photo }, headers: Record<string, string> = {}) {
  return new Request(`https://app.test/api/${kind === "mobile" ? "mobile/v1/" : ""}recipes/photo-import`, {
    method: "POST", headers: { Origin: kind === "web" ? "https://app.test" : "capacitor://localhost", "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("RECIPE_PHOTO_IMPORT_ENABLED", "true");
  vi.stubEnv("RECIPE_PHOTO_IMPORT_EXPIRES_AT", "2100-01-01T00:00:00+09:00");
  vi.stubEnv("OPENAI_API_KEY", "test-only-placeholder");
  mocks.getUser.mockResolvedValue({ data: { user: { id: userId, is_anonymous: false } }, error: null });
  mocks.profile.mockResolvedValue({ data: { household_id: householdId }, error: null });
  mocks.subscription.mockResolvedValue({ data: { status: "free", current_period_end: null }, error: null });
  mocks.firstMember.mockResolvedValue({ data: { id: userId }, error: null });
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      single: mocks.profile, maybeSingle: table === "household_billing_access" ? mocks.subscription : mocks.firstMember,
    };
    return query;
  });
  mocks.getServer.mockResolvedValue({ auth: { getUser: mocks.getUser }, from: mocks.from, rpc: mocks.userRpc });
  mocks.getAdmin.mockReturnValue({ rpc: mocks.adminRpc });
  mocks.adminRpc.mockImplementation(async (name: string) => ({ data: name === "reserve_recipe_photo_import_quota" ? reservation : true, error: null }));
  mocks.mobileAuth.mockResolvedValue({ supabase: mobileClient, userId, householdId });
  mocks.mobileContext.mockReturnValue({ user: { id: userId, is_anonymous: false } });
  mocks.extract.mockResolvedValue(draft);
});

afterEach(() => vi.unstubAllEnvs());

describe.each([
  ["web", webPost], ["mobile", mobilePost],
] as const)("写真取り込みAPI: %s", (kind, post) => {
  it("認証したユーザーの回数を先に予約し、保存せず下書きだけ返す", async () => {
    const result = await post(request(kind));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ version: 1, draft, usage: { tier: "family", limit: 30, remaining: 29 } });
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.adminRpc).toHaveBeenCalledTimes(2);
    expect(mocks.adminRpc).toHaveBeenCalledWith("reserve_recipe_photo_import_quota", { target_user_id: userId });
    expect(mocks.extract).toHaveBeenCalledTimes(1);
    expect(mocks.extract).toHaveBeenCalledWith(photo, expect.any(AbortSignal));
    expect(mocks.adminRpc).toHaveBeenLastCalledWith("finish_recipe_photo_import_quota", { target_user_id: userId, reservation_id: reservationId, succeeded: true });
    expect(mocks.adminRpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.extract.mock.invocationCallOrder[0]);
    expect(mocks.userRpc).not.toHaveBeenCalled();
  });

  it.each([3, 10])("%i枚を1つの下書きにまとめ、回数の予約と確定は各1回だけ行う", async count => {
    const images = Array.from({ length: count }, () => photo);
    const response = await post(request(kind, { images }));
    expect(response.status).toBe(200);
    expect(mocks.extract).toHaveBeenCalledWith(images, expect.any(AbortSignal));
    expect(mocks.extract).toHaveBeenCalledTimes(1);
    expect(mocks.adminRpc).toHaveBeenCalledTimes(2);
    expect(await response.json()).toMatchObject({ usage: { remaining: 29 } });
  });

  it.each([[], Array.from({ length: 11 }, () => photo), [photo, "bad"], "not-array", null])("不正な複数画像を予約前に拒否する: %j", async images => {
    const response = await post(request(kind, { images }));
    expect(response.status).toBe(400);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it("新旧形式の混在やクライアント指定の無制限フラグを拒否する", async () => {
    for (const body of [{ image: photo, images: [photo] }, { images: [photo], unlimited: true }]) {
      expect((await post(request(kind, body))).status).toBe(400);
    }
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it("DBが許可した本人の無制限枠を受け付け、残数を捏造しない", async () => {
    mocks.adminRpc.mockImplementation(async (name: string) => ({
      data: name === "reserve_recipe_photo_import_quota" ? { reservationId, tier: "unlimited", limit: null, remaining: null } : true,
      error: null,
    }));
    const response = await post(request(kind, { images: [photo, photo] }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ usage: { tier: "unlimited", limit: null, remaining: null } });
    expect(mocks.adminRpc).toHaveBeenCalledWith("reserve_recipe_photo_import_quota", { target_user_id: userId });
  });

  it("複数画像の解析が失敗したら1回分の予約を返す", async () => {
    mocks.extract.mockRejectedValue(new PhotoImportError("recipe_not_found", 422));
    const response = await post(request(kind, { images: [photo, photo, photo] }));
    expect(response.status).toBe(422);
    expect(mocks.adminRpc).toHaveBeenCalledTimes(2);
    expect(mocks.adminRpc).toHaveBeenLastCalledWith("finish_recipe_photo_import_quota", { target_user_id: userId, reservation_id: reservationId, succeeded: false });
  });

  it("ログイン前は画像処理や回数予約をしない", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    mocks.mobileAuth.mockResolvedValue(Response.json({ error: "unauthenticated" }, { status: 401 }));
    const result = await post(request(kind, { image: "invalid" }));
    expect(result.status).toBe(401);
    expect(await result.json()).toEqual({ error: "unauthenticated" });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it("匿名Supabaseユーザーには外部AIを使わせない", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: userId, is_anonymous: true } }, error: null });
    mocks.mobileContext.mockReturnValue({ user: { id: userId, is_anonymous: true } });
    expect((await post(request(kind))).status).toBe(401);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it("家族の利用権限がない場合は解析前に拒否する", async () => {
    mocks.profile.mockResolvedValue({ data: { household_id: null }, error: null });
    mocks.mobileAuth.mockResolvedValue(Response.json({ error: "family_access_required" }, { status: 403 }));
    const result = await post(request(kind));
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ error: "family_access_required" });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it.each([null, [], {}, { image: "https://example.test/photo.jpg" }, { image: photo, userId: "other-user" }, { image: 5 }, { image: "data:image/jpeg;base64,AAAA" }])("不正な画像入力を課金処理前に拒否する: %j", async body => {
    const result = await post(request(kind, body));
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ error: "invalid_image" });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it("JSON以外の本文と壊れたJSONを拒否する", async () => {
    expect((await post(request(kind, { image: photo }, { "Content-Type": "text/plain" }))).status).toBe(400);
    const bad = request(kind);
    expect((await post(new Request(bad.url, { method: "POST", headers: bad.headers, body: "{" }))).status).toBe(400);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it.each([undefined, "1"])("Content-Length=%sでもストリームを3MBまでに制限する", async contentLength => {
    let canceled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(2 * 1024 * 1024)); controller.enqueue(new Uint8Array(1024 * 1024 + 1)); },
      cancel() { canceled = true; },
    });
    const base = request(kind);
    if (contentLength) base.headers.set("Content-Length", contentLength);
    const streamed = new Request(base.url, { method: "POST", headers: base.headers, body: stream, duplex: "half" } as RequestInit & { duplex: "half" });
    const result = await post(streamed);
    expect(result.status).toBe(413);
    expect(await result.json()).toEqual({ error: "image_too_large" });
    expect(canceled).toBe(true);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it.each([
    ["RECIPE_PHOTO_IMPORT_ENABLED", "false"], ["RECIPE_PHOTO_IMPORT_ENABLED", ""], ["OPENAI_API_KEY", ""],
    ["RECIPE_PHOTO_IMPORT_EXPIRES_AT", ""], ["RECIPE_PHOTO_IMPORT_EXPIRES_AT", "2020-01-01T00:00:00Z"],
    ["RECIPE_PHOTO_IMPORT_EXPIRES_AT", "2100-01-01"], ["RECIPE_PHOTO_IMPORT_EXPIRES_AT", "2100-01-01T00:00:00"],
    ["RECIPE_PHOTO_IMPORT_EXPIRES_AT", "2100-02-31T00:00:00Z"], ["RECIPE_PHOTO_IMPORT_EXPIRES_AT", "invalid"],
  ])("設定が利用不可ならfail closedにする: %s=%s", async (name, value) => {
    vi.stubEnv(name, value);
    const result = await post(request(kind));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "photo_import_unavailable" });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it.each(["photo_import_free_limit", "photo_import_monthly_limit", "photo_import_service_limit"])("上限到達後はAIを呼ばない: %s", async code => {
    mocks.adminRpc.mockResolvedValue({ data: { error: code }, error: null });
    const result = await post(request(kind));
    expect(result.status).toBe(429);
    expect(await result.json()).toEqual({ error: code });
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it("回数予約中に期限切れになった場合もAIを呼ばない", async () => {
    mocks.adminRpc.mockImplementation(async (name: string) => {
      if (name === "finish_recipe_photo_import_quota") return { data: true, error: null };
      vi.stubEnv("RECIPE_PHOTO_IMPORT_EXPIRES_AT", "2020-01-01T00:00:00Z");
      return { data: reservation, error: null };
    });
    const result = await post(request(kind));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "photo_import_unavailable" });
    expect(mocks.adminRpc).toHaveBeenCalledTimes(2);
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: { message: "secret database diagnostics" } }, { data: null, error: null }, { data: "true", error: null },
  ])("DB予約の障害や不明な結果はAIを呼ばず閉じる", async value => {
    mocks.adminRpc.mockResolvedValue(value);
    const result = await post(request(kind));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "photo_import_unavailable" });
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it.each([
    ["photo_import_failed", 502], ["recipe_not_found", 422], ["photo_import_timeout", 504],
  ])("解析失敗は回数を返却し、外部AIの自動再試行はしない: %s", async (code, status) => {
    mocks.extract.mockRejectedValue(new PhotoImportError(code as string, status as number));
    const result = await post(request(kind));
    expect(result.status).toBe(status);
    expect(await result.json()).toEqual({ error: code });
    expect(mocks.adminRpc).toHaveBeenCalledTimes(2);
    expect(mocks.extract).toHaveBeenCalledTimes(1);
    expect(mocks.adminRpc).toHaveBeenLastCalledWith("finish_recipe_photo_import_quota", { target_user_id: userId, reservation_id: reservationId, succeeded: false });
    expect(mocks.userRpc).not.toHaveBeenCalled();
  });


  it("成功回数の確定に失敗したら下書きを返さず予約を補償する", async () => {
    mocks.adminRpc.mockImplementation(async (name: string, args: { succeeded?: boolean }) => ({
      data: name === "reserve_recipe_photo_import_quota" ? reservation : args.succeeded ? null : true,
      error: args.succeeded ? { message: "internal database failure" } : null,
    }));
    const result = await post(request(kind));
    expect(result.status).toBe(503);
    expect(mocks.adminRpc).toHaveBeenLastCalledWith("finish_recipe_photo_import_quota", { target_user_id: userId, reservation_id: reservationId, succeeded: false });
  });

  it("中止された要求はAIを呼ばず予約を返す", async () => {
    const controller = new AbortController();
    const req = new Request(request(kind), { signal: controller.signal });
    controller.abort();
    expect((await post(req)).status).toBe(502);
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(mocks.adminRpc).toHaveBeenLastCalledWith("finish_recipe_photo_import_quota", { target_user_id: userId, reservation_id: reservationId, succeeded: false });
  });

  it("返却DB障害でも内部情報を返さず元の読み取り失敗を伝える", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.extract.mockRejectedValue(new PhotoImportError("recipe_not_found", 422));
    mocks.adminRpc.mockImplementation(async (name: string) => ({ data: name === "reserve_recipe_photo_import_quota" ? reservation : null, error: null }));
    const result = await post(request(kind));
    expect(result.status).toBe(422);
    expect(await result.json()).toEqual({ error: "recipe_not_found" });
    expect(log).toHaveBeenCalledWith("recipe_photo_import_quota_release_failed");
    log.mockRestore();
  });

  it("予期しない例外の本文をレスポンスに出さない", async () => {
    mocks.extract.mockRejectedValue(new Error("secret provider response and image"));
    const result = await post(request(kind));
    expect(result.status).toBe(502);
    expect(await result.json()).toEqual({ error: "photo_import_failed" });
  });
});

describe("Originと認証コンテキスト", () => {
  it("未課金の家族メンバーも初回枠を利用し、残数はDBで判定する", async () => {
    mocks.firstMember.mockResolvedValue({ data: { id: "another-user" }, error: null });
    expect((await webPost(request("web"))).status).toBe(200);
    expect(mocks.subscription).not.toHaveBeenCalled();
    expect((await mobilePost(request("mobile"))).status).toBe(200);
    expect(mocks.mobileAuth).toHaveBeenCalledWith(expect.any(Request), "capacitor://localhost", { requireFamilyAccess: false });
  });

  it("Webは別originとoriginなしのCookieリクエストを拒否する", async () => {
    for (const origin of ["https://evil.test", ""]) {
      const result = await webPost(request("web", { image: photo }, { Origin: origin }));
      expect(result.status).toBe(403);
      expect(await result.json()).toEqual({ error: "origin_not_allowed" });
    }
    expect(mocks.getServer).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it("mobileは許可したnative originだけにCORSを返す", async () => {
    for (const origin of ["capacitor://localhost", "http://localhost"]) {
      const result = await mobilePost(request("mobile", { image: photo }, { Origin: origin }));
      expect(result.status).toBe(200);
      expect(result.headers.get("access-control-allow-origin")).toBe(origin);
    }
    const bad = await mobilePost(request("mobile", { image: photo }, { Origin: "https://evil.test" }));
    expect(bad.status).toBe(403);
    expect(bad.headers.has("access-control-allow-origin")).toBe(false);
  });

  it("mobileのOriginなしBearerリクエストにはCORSを付けない", async () => {
    const req = request("mobile"); req.headers.delete("Origin");
    const result = await mobilePost(req);
    expect(result.status).toBe(200);
    expect(result.headers.has("access-control-allow-origin")).toBe(false);
  });

  it("mobileの検証済みユーザーが存在しない・一致しない場合も拒否する", async () => {
    for (const context of [undefined, { user: { id: "other-user" } }]) {
      mocks.mobileContext.mockReturnValue(context);
      expect((await mobilePost(request("mobile"))).status).toBe(401);
    }
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it("認証サービスの障害は本文を出さず503で閉じる", async () => {
    mocks.getServer.mockRejectedValue(new Error("internal secret"));
    mocks.mobileAuth.mockRejectedValue(new Error("internal secret"));
    for (const [kind, post] of [["web", webPost], ["mobile", mobilePost]] as const) {
      const result = await post(request(kind));
      expect(result.status).toBe(503);
      expect(await result.json()).toEqual({ error: "photo_import_unavailable" });
    }
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it("OPTIONSは許可originのみ応答し、予約を消費しない", () => {
    expect(webOptions(request("web")).status).toBe(204);
    expect(webOptions(request("web", {}, { Origin: "https://evil.test" })).status).toBe(403);
    const allowed = mobileOptions(request("mobile"));
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-methods")).toBe("GET, POST, OPTIONS");
    expect(allowed.headers.get("cache-control")).toBe("private, no-store");
    expect(mobileOptions(request("mobile", {}, { Origin: "https://evil.test" })).status).toBe(403);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });
});


describe("写真取り込みの有料契約条件", () => {
  it.each(["web", "mobile"] as const)("%sで未課金の場合はAIも予約確定も呼ばない", async kind => {
    mocks.adminRpc.mockResolvedValue({ data: { error: "photo_import_paid_required" }, error: null });
    const response = await (kind === "web" ? webPost : mobilePost)(request(kind));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "photo_import_paid_required" });
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(mocks.adminRpc).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])("Webの事前確認はDBの本人判定 %s を返し予約しない", async canImportPhotos => {
    mocks.userRpc.mockResolvedValue({ data: { planId: "free", hasPaidPlan: false, canPlan: true, canShare: true, canAccess: true,
      canPurchase: true, trialActive: true, trialExpiresAt: null, billingUserId: null, canImportPhotos }, error: null });
    const response = await webGet();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 1, canImport: canImportPhotos });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.adminRpc).not.toHaveBeenCalled(); expect(mocks.extract).not.toHaveBeenCalled();
  });
  it.each([false, true])("モバイルの事前確認はDBの本人判定 %s を返す", async canImportPhotos => {
    mocks.mobileAuth.mockResolvedValue({ userId, householdId, supabase: { rpc: mocks.userRpc } });
    mocks.userRpc.mockResolvedValue({ data: { planId: "family_monthly", hasPaidPlan: true, canPlan: true, canShare: true, canAccess: true,
      canPurchase: false, trialActive: false, trialExpiresAt: null, billingUserId: null, canImportPhotos }, error: null });
    const response = await mobileGet(new Request("https://app.test/api/mobile/v1/recipes/photo-import", { headers: { Origin: "capacitor://localhost" } }));
    expect(await response.json()).toEqual({ version: 1, canImport: canImportPhotos });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("capacitor://localhost");
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });
  it("事前確認のDB障害で許可を補完しない", async () => {
    mocks.userRpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    expect((await webGet()).ok).toBe(false);
    expect(mocks.extract).not.toHaveBeenCalled();
  });
});
