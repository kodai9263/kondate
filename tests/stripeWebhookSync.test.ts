import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ construct: vi.fn(), sync: vi.fn() }));
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => ({ webhooks: { constructEvent: mocks.construct } }) }));
vi.mock("@/lib/billing/stripeSync", () => ({ syncStripeSubscription: mocks.sync }));
import { POST } from "@/app/api/stripe/webhook/route";
const request = () => new Request("https://example.test/api/stripe/webhook", {
  method: "POST", headers: { "stripe-signature": "test-signature" }, body: "signed-test-body",
});
beforeEach(() => { vi.resetAllMocks(); vi.stubEnv("STRIPE_WEBHOOK_SECRET", "test-webhook-secret"); mocks.sync.mockResolvedValue(undefined); });
afterEach(() => vi.unstubAllEnvs());

describe("Stripe署名通知と世代同期", () => {
  it("署名を確認できない通知は同期しない", async () => {
    mocks.construct.mockImplementation(() => { throw new Error("invalid"); });
    expect((await POST(request())).status).toBe(400);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
  it("契約更新のイベント内容を直接保存せず最新取得へ渡す", async () => {
    mocks.construct.mockReturnValue({ type: "customer.subscription.updated", data: { object: { id: "sub_existing", metadata: { household_id: "home" } } } });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledWith(expect.any(Object), "sub_existing", "home");
  });
  it.each(["sub_checkout", { id: "sub_checkout" }])("Checkoutの購読IDを世代同期へ渡す (%j)", async subscription => {
    mocks.construct.mockReturnValue({ type: "checkout.session.completed", data: { object: { subscription, metadata: { household_id: "home" } } } });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledWith(expect.any(Object), "sub_checkout", "home");
  });
  it.each(["unavailable", "stripe_sync_superseded"])("同期失敗・世代競合ではStripeが再送できるエラーを返す (%s)", async error => {
    mocks.construct.mockReturnValue({ type: "customer.subscription.deleted", data: { object: { id: "sub_existing", metadata: { household_id: "home" } } } });
    mocks.sync.mockRejectedValue(new Error(error));
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "subscription_sync_failed" });
  });
  it("対象外のイベントは契約を変更しない", async () => {
    mocks.construct.mockReturnValue({ type: "payment_intent.created", data: { object: {} } });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});
