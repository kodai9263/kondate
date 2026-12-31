import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ context: vi.fn(), create: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/billing/context", () => ({ getBillingContext: mocks.context }));
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => ({ checkout: { sessions: { create: mocks.create } } }), getAppUrl: () => "https://example.test", isMissingStripeCustomerError: () => false }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }) }) }) }));
import { POST } from "@/app/api/billing/checkout/route";

const context = { userId: "22222222-2222-4222-8222-222222222222", householdId: "home", email: "test@example.test",
  access: { hasPaidPlan: false, trialActive: false, canPurchase: true } };
const request = (planId = "individual_monthly") => new Request("https://example.test/api/billing/checkout", { method: "POST", body: JSON.stringify({ planId }), headers: { "content-type": "application/json" } });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue(context);
  mocks.read.mockResolvedValue({ data: null, error: null });
  mocks.create.mockResolvedValue({ url: "https://checkout.example.test" });
  vi.stubEnv("STRIPE_PRICE_INDIVIDUAL_MONTHLY", "price_monthly");
  vi.stubEnv("STRIPE_PRICE_INDIVIDUAL_YEARLY", "price_yearly");
});
afterEach(() => vi.unstubAllEnvs());

describe("個人プランのWeb申し込み", () => {
  it.each(["individual_monthly", "individual_yearly"])("%sの購入者を契約metadataに保存する", async (planId) => {
    const response = await POST(request(planId));
    expect(response.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      subscription_data: { metadata: { household_id: "home", plan_id: planId, user_id: context.userId } },
      line_items: [{ price: planId.endsWith("yearly") ? "price_yearly" : "price_monthly", quantity: 1 }],
    }), { idempotencyKey: expect.stringMatching(new RegExp(`^checkout:home:${planId}:\\d+:email$`)) });
  });
  it("無料体験中も本人の申し込みで決済を作成し、追加の無料期間は付けない", async () => {
    mocks.context.mockResolvedValue({ ...context, access: { ...context.access, trialActive: true } });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create.mock.calls[0][0].subscription_data).not.toHaveProperty("trial_end");
    expect(mocks.create.mock.calls[0][0].subscription_data).not.toHaveProperty("trial_period_days");
  });
  it("無料体験中の招待メンバーは決済を作成できない", async () => {
    mocks.context.mockResolvedValue({ ...context, access: { ...context.access, trialActive: true, canPurchase: false } });
    expect((await POST(request())).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("アクセスを失った招待者は契約を作成できない", async () => {
    mocks.context.mockResolvedValue({ ...context, access: { ...context.access, canPurchase: false } });
    expect((await POST(request())).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("有効な契約がある場合は二重に申し込めない", async () => {
    mocks.context.mockResolvedValue({ ...context, access: { ...context.access, hasPaidPlan: true, canPurchase: false } });
    expect((await POST(request())).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("商品未設定時は固定の表示価格で決済を作らない", async () => {
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL_MONTHLY", "");
    expect((await POST(request())).status).toBe(503);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("同じ申し込みの連続送信には同じ再送防止キーを付ける", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    try {
      await POST(request());
      await POST(request());
      expect(mocks.create.mock.calls[0][1]).toEqual(mocks.create.mock.calls[1][1]);
    } finally { vi.restoreAllMocks(); }
  });
});
