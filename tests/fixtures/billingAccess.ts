import type { HouseholdAccess } from "@/lib/billing/access";

export function billingAccess(overrides: Partial<HouseholdAccess> = {}): HouseholdAccess {
  return {
    planId: "free", hasPaidPlan: false, canPlan: false, canShare: false,
    canAccess: true, canPurchase: true, trialActive: false, trialExpiresAt: null,
    billingUserId: null, canImportPhotos: false, ...overrides,
  };
}
