import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getStripe: vi.fn(), buildRecord: vi.fn(), getAdmin: vi.fn(), retrieve: vi.fn() }));
vi.mock("@/lib/billing/stripe", () => ({ getStripe: mocks.getStripe }));
vi.mock("@/lib/billing/subscriptionSync", () => ({
  buildSubscriptionUpsert: mocks.buildRecord,
  resolveCheckoutSubscription: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: mocks.getAdmin }));

import { POST } from "@/app/api/stripe/webhook/route";

function request() {
  return new Request("https://example.test/api/stripe/webhook", {
    method: "POST", headers: { "stripe-signature": "valid" }, body: "event",
  });
}

function fakeAdmin(deleted: boolean) {
  const rpc = vi.fn(async (name: string) => ({ data: name === "claim_household_stripe_sync" ? (deleted ? null : "sync-token") : true, error: null }));
  mocks.getAdmin.mockReturnValue({ rpc });
  return { rpc };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.STRIPE_WEBHOOK_SECRET = "test-secret";
  process.env.ACCOUNT_DELETION_ENABLED = "true";
  mocks.getStripe.mockReturnValue({ webhooks: { constructEvent: () => ({
    type: "customer.subscription.updated", data: { object: { id: "sub-1", metadata: { household_id: "household-1", plan_id: "family_yearly" } } },
  }) }, subscriptions: { retrieve: mocks.retrieve } });
  mocks.retrieve.mockResolvedValue({ id: "sub-1", metadata: { household_id: "household-1", plan_id: "individual_monthly" } });
  mocks.buildRecord.mockReturnValue({ household_id: "household-1", status: "active" });
});

afterEach(() => {
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.ACCOUNT_DELETION_ENABLED;
});

describe("退会後のStripe通知", () => {
  it("最後の家族の退会後に契約行を復活させない", async () => {
    const { rpc } = fakeAdmin(true);
    expect((await POST(request())).status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("claim_household_stripe_sync", { target_household_id: "household-1" });
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it("退会していない家族の契約は通常どおり更新する", async () => {
    const { rpc } = fakeAdmin(false);
    expect((await POST(request())).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("apply_household_stripe_sync", { sync_token_input: "sync-token", subscription_input: { household_id: "household-1", status: "active" } });
  });

  it("遅れて届いた家族プランの通知を、そのまま再適用しない", async () => {
    fakeAdmin(false);
    expect((await POST(request())).status).toBe(200);
    expect(mocks.retrieve).toHaveBeenCalledWith("sub-1");
    expect(mocks.buildRecord).toHaveBeenCalledWith({ id: "sub-1", metadata: { household_id: "household-1", plan_id: "individual_monthly" } });
  });
});
