import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { buildSubscriptionUpsert } from "@/lib/billing/subscriptionSync";

const mocks = vi.hoisted(() => ({ context: vi.fn(), lookup: vi.fn(), customer: vi.fn(),
  subscription: vi.fn(), update: vi.fn(), portal: vi.fn() }));
vi.mock("@/lib/billing/context", () => ({ getBillingContext: mocks.context }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.lookup }) }) }),
}) }));
vi.mock("@/lib/billing/stripe", async original => ({
  ...await original<typeof import("@/lib/billing/stripe")>(),
  getAppUrl: () => "https://example.test",
  getStripe: () => ({ customers: { retrieve: mocks.customer }, subscriptions: { retrieve: mocks.subscription, update: mocks.update },
    billingPortal: { sessions: { create: mocks.portal } } }),
}));
import { POST } from "@/app/api/billing/portal/route";

const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const household = "20000000-0000-4000-8000-000000000001";
const legacy = { stripe_customer_id: "cus_legacy", stripe_subscription_id: "sub_legacy", billing_user_id: null };
let subscription: Stripe.Subscription;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STRIPE_LEGACY_OWNER_VERIFICATION_ENABLED", "true");
  mocks.context.mockResolvedValue({ userId: owner, email: "owner@example.test", emailVerified: true,
    householdId: household, access: { canAccess: true } });
  mocks.lookup.mockResolvedValue({ data: legacy, error: null });
  mocks.customer.mockResolvedValue({ id: "cus_legacy", email: "owner@example.test", deleted: false });
  subscription = { id: "sub_legacy", customer: "cus_legacy", status: "active", current_period_end: 2_000_000_000,
    cancel_at_period_end: false, metadata: { household_id: household, plan_id: "family_monthly", campaign: "preserve" },
    items: { data: [] } } as unknown as Stripe.Subscription;
  mocks.subscription.mockImplementation(async () => subscription);
  mocks.update.mockImplementation(async (_id: string, input: Stripe.SubscriptionUpdateParams) => {
    subscription = { ...subscription, metadata: { ...subscription.metadata, ...input.metadata } } as Stripe.Subscription;
    return subscription;
  });
  mocks.portal.mockResolvedValue({ url: "https://billing.stripe.test/session" });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("既存Stripe契約の本人確認", () => {
  it.each(["", "false"])("本番のメール確認設定を確認するまでは所有者移行を実行しない (%s)", async value => {
    vi.stubEnv("STRIPE_LEGACY_OWNER_VERIFICATION_ENABLED", value);
    const response = await POST();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "purchase_owner_unverified" });
    expect(mocks.customer).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.portal).not.toHaveBeenCalled();
  });
  it("確認済みメールが元の顧客に一致した本人だけ所有者を補完する", async () => {
    const response = await POST();
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith("sub_legacy", { metadata: { user_id: owner } },
      { idempotencyKey: `billing-owner:sub_legacy:${owner}` });
    expect(subscription.metadata).toEqual({ household_id: household, plan_id: "family_monthly", campaign: "preserve", user_id: owner });
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(mocks.portal.mock.invocationCallOrder[0]);
    expect(mocks.portal).toHaveBeenCalledWith({ customer: "cus_legacy", return_url: "https://example.test/account" });
  });

  it("元の購入者以外の家族にはPortalを発行しない", async () => {
    mocks.context.mockResolvedValue({ userId: other, email: "family@example.test", emailVerified: true,
      householdId: household, access: { canAccess: true } });
    expect((await POST()).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.portal).not.toHaveBeenCalled();
  });

  it("メール未確認ならStripeの読取も変更も行わない", async () => {
    mocks.context.mockResolvedValue({ userId: owner, email: "owner@example.test", emailVerified: false,
      householdId: household, access: { canAccess: true } });
    const response = await POST();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "email_verification_required" });
    expect(mocks.customer).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.portal).not.toHaveBeenCalled();
  });

  it.each(["household", "customer", "existing_owner"])("契約の対応先が違う場合は拒否する (%s)", async kind => {
    if (kind === "household") subscription.metadata.household_id = "other-household";
    if (kind === "customer") subscription.customer = "cus_other";
    if (kind === "existing_owner") subscription.metadata.user_id = other;
    expect((await POST()).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.portal).not.toHaveBeenCalled();
  });

  it("削除済み顧客は本人確認に使わない", async () => {
    mocks.customer.mockResolvedValue({ id: "cus_legacy", deleted: true });
    expect((await POST()).status).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.portal).not.toHaveBeenCalled();
  });

  it("同じ本人の再試行では既存metadataを書き換えない", async () => {
    subscription.metadata.user_id = owner;
    expect((await POST()).status).toBe(200);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("所有者記録がある契約は本人だけに管理を許可する", async () => {
    mocks.lookup.mockResolvedValue({ data: { ...legacy, billing_user_id: owner }, error: null });
    expect((await POST()).status).toBe(200);
    expect(mocks.customer).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
    mocks.portal.mockClear();
    mocks.lookup.mockResolvedValue({ data: { ...legacy, billing_user_id: other }, error: null });
    expect((await POST()).status).toBe(403);
    expect(mocks.portal).not.toHaveBeenCalled();
  });

  it("本人確認情報を保存できなければプラン変更画面を開かない", async () => {
    mocks.update.mockRejectedValue(new Error("offline"));
    expect((await POST()).status).toBe(502);
    expect(mocks.portal).not.toHaveBeenCalled();
  });

  it("契約IDがない既存レコードの所有者を推測しない", async () => {
    mocks.lookup.mockResolvedValue({ data: { ...legacy, stripe_subscription_id: null }, error: null });
    expect((await POST()).status).toBe(403);
    expect(mocks.customer).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
  });

  it("本人確認後に個人へ切り替えても署名済み通知から所有者を特定できる", async () => {
    expect((await POST()).status).toBe(200);
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL_MONTHLY", "price_individual");
    const changed = { ...subscription, items: { data: [{ price: { id: "price_individual" } }] } } as Stripe.Subscription;
    expect(buildSubscriptionUpsert(changed)).toMatchObject({ plan_id: "individual_monthly", billing_user_id: owner, household_id: household });
  });
});
