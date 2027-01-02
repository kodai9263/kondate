import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), getHouseholdAccess: vi.fn(), planningAccess: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/mobile", () => ({ createMobileRequestClient: mocks.createClient }));
vi.mock("@/lib/billing/access", () => ({ getHouseholdAccess: mocks.getHouseholdAccess }));
vi.mock("@/lib/billing/firstWeek.server", () => ({ getFirstWeekAccess: mocks.planningAccess }));

import { POST, OPTIONS } from "@/app/api/mobile/v1/today/servings/route";

const input = { date: "2027-01-02", familySize: { adultCount: 2, childCount: 2 } };
const defaultFamilySize = { adultCount: 2, childCount: 3 };
const token = "test-token-for-mobile-request";

function request(body: unknown = input, origin = "capacitor://localhost", authorized = true) {
  return new Request("https://example.test/api/mobile/v1/today/servings", { method: "POST",
    headers: { origin, "content-type": "application/json", ...(authorized ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers(); vi.setSystemTime(new Date("2027-01-02T14:59:00Z"));
  mocks.createClient.mockReturnValue({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { household_id: "home" }, error: null }) }) }) }),
    rpc: mocks.rpc,
  });
  mocks.getHouseholdAccess.mockResolvedValue({ canAccess: true, canPlan: true, hasPaidPlan: true });
  mocks.planningAccess.mockResolvedValue({ paid: true, canPlan: true, trial: null });
  mocks.rpc.mockImplementation(async (_name, args) => ({ data: { defaultFamilySize,
    override: args.adults === null ? null : { adultCount: args.adults, childCount: args.children } }, error: null }));
});
afterEach(() => vi.useRealTimers());

describe("今日だけの夕食人数を保存するスマホAPI", () => {
  it("本人の家庭へ当日だけの人数を渡し、通常人数とは別に返す", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("save_today_dinner_servings", { target_date: "2027-01-02", adults: 2, children: 2 });
    expect(await response.json()).toEqual({ state: { defaultFamilySize, familySize: input.familySize, override: input.familySize, servings: 3.2 } });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
    expect(OPTIONS(request()).headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
  });

  it("解除時は通常の人数に戻る", async () => {
    const response = await POST(request({ ...input, familySize: null }));
    expect(await response.json()).toEqual({ state: { defaultFamilySize, familySize: defaultFamilySize, override: null, servings: 4 } });
    expect(mocks.rpc).toHaveBeenCalledWith("save_today_dinner_servings", { target_date: "2027-01-02", adults: null, children: null });
  });

  it("未認証・許可外の出所・家庭への利用権がない場合は書き込まない", async () => {
    expect((await POST(request(input, "capacitor://localhost", false))).status).toBe(401);
    expect((await POST(request(input, "https://other.example"))).status).toBe(403);
    mocks.getHouseholdAccess.mockResolvedValue({ canAccess: false });
    expect((await POST(request())).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("無料体験終了と初期設定未完了は書き込まない", async () => {
    mocks.planningAccess.mockResolvedValue({ paid: false, canPlan: false, trial: {} });
    expect((await POST(request())).status).toBe(403);
    mocks.planningAccess.mockResolvedValue({ paid: false, canPlan: true, trial: null });
    expect(await (await POST(request())).json()).toEqual({ error: "planner_setup_required" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("範囲外の人数や世帯の持ち込みを拒否する", async () => {
    expect((await POST(request({ ...input, familySize: { adultCount: 2, childCount: -1 } }))).status).toBe(400);
    expect((await POST(request({ ...input, householdId: "other" }))).status).toBe(400);
    expect((await POST(request({ ...input, date: "2027-02-30" }))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("翌日に持ち越した画面からの保存は拒否して再読み込みを促す", async () => {
    vi.setSystemTime(new Date("2027-01-02T15:00:00Z"));
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "dinner_date_changed" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("DBで日付が変わった場合や保存が失敗した場合は成功を返さない", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "dinner_date_changed" } });
    expect((await POST(request())).status).toBe(409);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    expect((await POST(request())).status).toBe(503);
    mocks.rpc.mockResolvedValueOnce({ data: { defaultFamilySize, override: { adultCount: 0, childCount: 0 } }, error: null });
    expect((await POST(request())).status).toBe(503);
  });
});
