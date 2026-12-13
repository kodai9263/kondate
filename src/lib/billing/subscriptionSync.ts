import type Stripe from "stripe";
import { getSubscriptionCurrentPeriodEnd } from "@/lib/billing/stripe";
import { billingPlans, isIndividualPlan, paidPlanIds, type PaidBillingPlanId } from "@/lib/billing/plans";

export async function resolveCheckoutSubscription(
  session: Stripe.Checkout.Session,
  retrieve: (subscriptionId: string) => Promise<Stripe.Subscription>,
): Promise<Stripe.Subscription | null> {
  if (!session.subscription) return null;
  return typeof session.subscription === "string"
    ? retrieve(session.subscription)
    : session.subscription;
}

export function buildSubscriptionUpsert(subscription: Stripe.Subscription) {
  const householdId = subscription.metadata?.household_id;
  if (!householdId) return null;

  // プラン変更後もmetadataは残るため、現在のPriceを優先して利用権限を決める。
  const priceIds = subscription.items.data.map((item) => item.price?.id).filter(Boolean);
  const configuredPlans = billingPlans.filter((plan) => plan.stripePriceEnv && process.env[plan.stripePriceEnv]);
  const pricePlans = configuredPlans.filter((plan) => priceIds.includes(process.env[plan.stripePriceEnv!]!));
  const metadataPlan = subscription.metadata?.plan_id;
  let planId: PaidBillingPlanId;
  if (pricePlans.length === 1) planId = pricePlans[0].id as PaidBillingPlanId;
  else if (pricePlans.length > 1 || (priceIds.length > 0 && configuredPlans.length > 0)) throw new Error("unsupported_subscription_price");
  else if (paidPlanIds.some((id) => id === metadataPlan)) planId = metadataPlan as PaidBillingPlanId;
  else throw new Error("unsupported_subscription_plan");

  const userId = subscription.metadata?.user_id;
  const validUserId = userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId) ? userId : null;
  if (isIndividualPlan(planId) && !validUserId) throw new Error("individual_billing_owner_required");

  return {
    household_id: householdId,
    plan_id: planId,
    ...(validUserId ? { billing_user_id: validUserId } : {}),
    status: subscription.status,
    stripe_customer_id: String(subscription.customer),
    stripe_subscription_id: subscription.id,
    current_period_end: getSubscriptionCurrentPeriodEnd(subscription),
    cancel_at_period_end: subscription.cancel_at_period_end,
    updated_at: new Date().toISOString(),
  };
}
