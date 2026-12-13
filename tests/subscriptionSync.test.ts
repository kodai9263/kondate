import { afterEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { buildSubscriptionUpsert, resolveCheckoutSubscription } from "@/lib/billing/subscriptionSync";
afterEach(() => vi.unstubAllEnvs());

function subscription(overrides: Partial<Stripe.Subscription> = {}) {
  return {
    id: "sub_live_family",
    customer: "cus_live_family",
    status: "active",
    cancel_at_period_end: false,
    metadata: {
      household_id: "11111111-1111-4111-8111-111111111111",
      plan_id: "family_yearly",
    },
    items: { data: [{ current_period_end: 1_800_000_000 }] },
    ...overrides,
  } as Stripe.Subscription;
}

describe("resolveCheckoutSubscription", () => {
  it("Checkoutの購読IDから実際のSubscriptionを取得する", async () => {
    const activeSubscription = subscription();
    const retrieve = vi.fn().mockResolvedValue(activeSubscription);

    await expect(resolveCheckoutSubscription({ subscription: "sub_live_family" } as Stripe.Checkout.Session, retrieve)).resolves.toBe(activeSubscription);
    expect(retrieve).toHaveBeenCalledWith("sub_live_family");
  });

  it("Subscriptionが展開済みなら再取得しない", async () => {
    const activeSubscription = subscription();
    const retrieve = vi.fn();

    await expect(resolveCheckoutSubscription({ subscription: activeSubscription } as Stripe.Checkout.Session, retrieve)).resolves.toBe(activeSubscription);
    expect(retrieve).not.toHaveBeenCalled();
  });
});

describe("buildSubscriptionUpsert", () => {
  it("Stripeの有効状態と契約情報をそのまま保存する", () => {
    expect(buildSubscriptionUpsert(subscription())).toMatchObject({
      household_id: "11111111-1111-4111-8111-111111111111",
      plan_id: "family_yearly",
      status: "active",
      stripe_customer_id: "cus_live_family",
      stripe_subscription_id: "sub_live_family",
      current_period_end: "2027-01-15T08:00:00.000Z",
      cancel_at_period_end: false,
    });
  });

  it("家族IDがないイベントは保存しない", () => {
    expect(buildSubscriptionUpsert(subscription({ metadata: {} }))).toBeNull();
  });

  it("個人契約は本人IDを保存する", () => {
    expect(buildSubscriptionUpsert(subscription({ metadata: { household_id: "home", plan_id: "individual_yearly", user_id: "22222222-2222-4222-8222-222222222222" } })))
      .toMatchObject({ plan_id: "individual_yearly", billing_user_id: "22222222-2222-4222-8222-222222222222" });
  });

  it("個人契約者を特定できない通知を家族権限として保存しない", () => {
    expect(() => buildSubscriptionUpsert(subscription({ metadata: { household_id: "home", plan_id: "individual_monthly" } })))
      .toThrow("individual_billing_owner_required");
  });

  it("プラン変更前のmetadataより実際のPriceを優先する", () => {
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL_MONTHLY", "price_individual");
    const value = subscription({ metadata: { household_id: "home", plan_id: "family_yearly", user_id: "22222222-2222-4222-8222-222222222222" } });
    value.items.data[0].price = { id: "price_individual" } as Stripe.Price;
    expect(buildSubscriptionUpsert(value)?.plan_id).toBe("individual_monthly");
  });

  it("未知のPriceを古い家族metadataで有効化しない", () => {
    vi.stubEnv("STRIPE_PRICE_FAMILY_YEARLY", "price_family");
    const value = subscription();
    value.items.data[0].price = { id: "price_unknown" } as Stripe.Price;
    expect(() => buildSubscriptionUpsert(value)).toThrow("unsupported_subscription_price");
  });
});
