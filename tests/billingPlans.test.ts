import { describe, expect, it } from "vitest";
import { billingPlans, getPaidPlan } from "@/lib/billing/plans";

describe("billingPlans", () => {
  it("無料と個人・家族それぞれの月払いと年払いを提供する", () => {
    expect(billingPlans.map((plan) => plan.id)).toEqual(["free", "individual_monthly", "individual_yearly", "family_monthly", "family_yearly"]);
  });

  it("有料プランだけStripe Price環境変数を持つ", () => {
    expect(getPaidPlan("family_monthly").stripePriceEnv).toBe("STRIPE_PRICE_FAMILY_MONTHLY");
    expect(getPaidPlan("family_yearly").stripePriceEnv).toBe("STRIPE_PRICE_FAMILY_YEARLY");
    expect(getPaidPlan("individual_monthly").stripePriceEnv).toBe("STRIPE_PRICE_INDIVIDUAL_MONTHLY");
    expect(getPaidPlan("individual_yearly").stripePriceEnv).toBe("STRIPE_PRICE_INDIVIDUAL_YEARLY");
    expect(getPaidPlan("individual_monthly").priceLabel).toBe("月300円");
    expect(getPaidPlan("individual_yearly").priceLabel).toBe("年3,000円");
  });
});
