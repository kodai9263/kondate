import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({ rpc: mocks.rpc }) }));
import { syncStripeSubscription } from "@/lib/billing/stripeSync";
const household = "10000000-0000-4000-8000-000000000011";
const user = "10000000-0000-4000-8000-000000000012";
const subscription = (plan: string) => ({ id: "sub_current", customer: "cus_current", status: "active", cancel_at_period_end: false,
  metadata: { household_id: household, plan_id: plan, user_id: user }, items: { data: [] } }) as unknown as Stripe.Subscription;
let generation: number;
let saved: Record<string, unknown> | null;
beforeEach(() => {
  vi.resetAllMocks(); generation = 0; saved = null;
  mocks.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "claim_household_stripe_sync") return { data: `generation-${++generation}`, error: null };
    const current = args.sync_token_input === `generation-${generation}`;
    if (current) saved = args.subscription_input as Record<string, unknown>;
    return current ? { data: true, error: null } : { data: null, error: new Error("stripe_sync_superseded") };
  });
});

describe("Stripe通知の世代制御", () => {
  it("競合した古い家族取得は再送させ、再取得した最新個人契約を反映する", async () => {
    let releaseOld!: (value: Stripe.Subscription) => void;
    const oldRead = new Promise<Stripe.Subscription>(resolve => { releaseOld = resolve; });
    const retrieve = vi.fn().mockReturnValueOnce(oldRead).mockResolvedValue(subscription("individual_monthly"));
    const stripe = { subscriptions: { retrieve } } as unknown as Pick<Stripe, "subscriptions">;
    const oldSync = syncStripeSubscription(stripe, "sub_current", household);
    await vi.waitFor(() => expect(retrieve).toHaveBeenCalledTimes(1));
    await syncStripeSubscription(stripe, "sub_current", household);
    releaseOld(subscription("family_yearly"));
    await expect(oldSync).rejects.toThrow("stripe_sync_superseded");
    expect(saved).toMatchObject({ plan_id: "individual_monthly", billing_user_id: user });
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "apply_household_stripe_sync").map(([,args]) => args.sync_token_input))
      .toEqual(["generation-2", "generation-1"]);
    await syncStripeSubscription(stripe, "sub_current", household);
    expect(saved).toMatchObject({ plan_id: "individual_monthly", billing_user_id: user });
  });

  it("世代の取得後に必ず最新のStripe状態を取得する", async () => {
    const retrieve = vi.fn().mockResolvedValue(subscription("family_monthly"));
    await syncStripeSubscription({ subscriptions: { retrieve } } as unknown as Pick<Stripe, "subscriptions">, "sub_current", household);
    expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(retrieve.mock.invocationCallOrder[0]);
    expect(mocks.rpc).toHaveBeenLastCalledWith("apply_household_stripe_sync", expect.objectContaining({ sync_token_input: "generation-1" }));
  });

  it("退会済み・削除済み世帯ではStripe取得と反映をしない", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    const retrieve = vi.fn();
    await syncStripeSubscription({ subscriptions: { retrieve } } as unknown as Pick<Stripe, "subscriptions">, "sub_current", household);
    expect(retrieve).not.toHaveBeenCalled(); expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("Stripe取得に失敗した通知では契約を更新しない", async () => {
    const retrieve = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(syncStripeSubscription({ subscriptions: { retrieve } } as unknown as Pick<Stripe, "subscriptions">, "sub_current", household))
      .rejects.toThrow("offline");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("世帯の異なる取得結果を反映しない", async () => {
    const retrieve = vi.fn().mockResolvedValue({ ...subscription("family_monthly"), metadata: { household_id: "other", plan_id: "family_monthly" } });
    await expect(syncStripeSubscription({ subscriptions: { retrieve } } as unknown as Pick<Stripe, "subscriptions">, "sub_current", household))
      .rejects.toThrow("stripe_household_mismatch");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("DB反映の失敗を成功扱いにせずwebhook再試行へ返す", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: "generation-1", error: null }).mockResolvedValueOnce({ data: null, error: new Error("db failed") });
    const retrieve = vi.fn().mockResolvedValue(subscription("individual_yearly"));
    await expect(syncStripeSubscription({ subscriptions: { retrieve } } as unknown as Pick<Stripe, "subscriptions">, "sub_current", household))
      .rejects.toThrow("db failed");
  });
});
