import type { HouseholdAccess } from "./access";

export const premiumFeatureKeys = [
  "family_sharing",
  "shopping_sync",
  "persisted_task_checks",
  "seasonal_templates",
  "child_feedback",
  "unlimited_nutrition_plans",
  "unlimited_custom_recipes",
] as const;

export type PremiumFeatureKey = (typeof premiumFeatureKeys)[number];

const activeStatuses = new Set(["active", "trialing"]);

export function isActiveSubscriptionStatus(status: string, currentPeriodEnd?: string | null): boolean {
  if (!activeStatuses.has(status)) return false;
  if (!currentPeriodEnd) return true;
  return new Date(currentPeriodEnd).getTime() > Date.now();
}

export function getEntitlements(input: Pick<HouseholdAccess, "canAccess" | "canPlan" | "canShare">): Record<PremiumFeatureKey, boolean> {
  return premiumFeatureKeys.reduce(
    (acc, key) => {
      if (key === "family_sharing") acc[key] = input.canAccess && input.canShare;
      else if (key === "unlimited_custom_recipes") acc[key] = input.canAccess;
      else acc[key] = input.canAccess && input.canPlan;
      return acc;
    },
    {} as Record<PremiumFeatureKey, boolean>,
  );
}
