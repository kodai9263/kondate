import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), is: vi.fn(), contains: vi.fn(), or:vi.fn(), gt: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.create }));
import { GET, OPTIONS } from "@/app/api/mobile/v1/public-recipes/route";
const id = "20000000-0000-4000-8000-000000000091";
let result: { data: unknown[]; error: unknown };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-key");
  result = { data: [{ id, name: "自作", servings_base: 4, cook_minutes: 60, recipe_steps: [
    { phase: "evening", position: 1, text: "後の工程" }, { phase: "seasoning", position: 0, text: "材料" },
    { phase: "morning", position: 0, text: "下準備" }, { phase: "evening", position: 0, text: "最初の工程" },
  ] }], error: null };
  const chain = { select: () => chain, is: (...args: unknown[]) => { mocks.is(...args); return chain; }, contains: (...args: unknown[]) => { mocks.contains(...args); return chain; }, or:(...args:unknown[])=>{mocks.or(...args);return chain;}, order: () => chain, limit: () => chain, gt: (...args: unknown[]) => { mocks.gt(...args); return chain; }, then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) };
  mocks.create.mockReturnValue({ from: () => chain });
});
const request = (query = "", origin = "capacitor://localhost") => new Request("https://app.test/api/mobile/v1/public-recipes" + query, { headers: { Origin: origin, Authorization: "Bearer ignored", Cookie: "private-session" } });
describe("未ログイン向けの自作公開メニュー", () => {
  it("匿名クライアントで公開コピーだけを検索し、工程を順序付きで返す", async () => {
    const response = await GET(request());
    expect(await response.json()).toEqual({ items: [{ id: "published:" + id, name: "自作", minutes: 60, servings: 4, custom: false, ingredients: ["材料"], steps: ["【下準備】下準備", "最初の工程", "後の工程"] }], next: null });
    expect(mocks.create).toHaveBeenCalledWith("https://example.supabase.co", "public-key", { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    expect(mocks.is).toHaveBeenCalledWith("household_id", null);
    expect(mocks.is).toHaveBeenCalledWith("archived_at", null);
    expect(mocks.contains).toHaveBeenCalledWith("meta", { visibility: "community" });
    expect(mocks.or).toHaveBeenCalledWith("meta->>owner_original.eq.true,meta->>household_publication.eq.true");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
  });
  it("不許可Originと不正カーソルをDB照会前に拒否する", async () => {
    expect(OPTIONS(request()).status).toBe(204);
    expect(OPTIONS(request("", "https://evil.test")).status).toBe(403);
    expect((await GET(request("", "https://evil.test"))).status).toBe(403);
    expect((await GET(request("?after=invalid"))).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("続きの取得と障害時の再試行を扱う", async () => {
    result.data = Array.from({ length: 100 }, () => result.data[0]);
    expect((await (await GET(request("?after=" + id))).json()).next).toBe(id);
    expect(mocks.gt).toHaveBeenCalledWith("id", id);
    result.error = { message: "db error" };
    expect((await GET(request())).status).toBe(503);
  });
});
