import type Stripe from "stripe";

export type LegacyStripeOwner = {
  userId: string;
  email: string;
  emailVerified: boolean;
  householdId: string;
  customerId: string;
  subscriptionId: string;
};

export async function verifyLegacyStripeOwner(stripe: Pick<Stripe, "customers" | "subscriptions">, identity: LegacyStripeOwner): Promise<Stripe.Subscription> {
  if (process.env.STRIPE_LEGACY_OWNER_VERIFICATION_ENABLED !== "true") throw new Error("purchase_owner_unverified");
  if (!identity.emailVerified) throw new Error("email_verification_required");
  const [customer, subscription] = await Promise.all([
    stripe.customers.retrieve(identity.customerId),
    stripe.subscriptions.retrieve(identity.subscriptionId),
  ]);
  if (customer.deleted) throw new Error("stripe_customer_not_found");
  const subscriptionCustomer = typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
  if (customer.email !== identity.email || subscriptionCustomer !== identity.customerId
    || subscription.metadata.household_id !== identity.householdId
    || (subscription.metadata.user_id && subscription.metadata.user_id !== identity.userId)) {
    throw new Error("purchase_owner_mismatch");
  }
  if (subscription.metadata.user_id === identity.userId) return subscription;

  // Stripeは指定したmetadataキーだけを追加する。既存キー・価格・更新日は送信しない。
  const updated = await stripe.subscriptions.update(identity.subscriptionId, {
    metadata: { user_id: identity.userId },
  }, { idempotencyKey: `billing-owner:${identity.subscriptionId}:${identity.userId}` });
  if (updated.metadata.user_id !== identity.userId || updated.metadata.household_id !== identity.householdId) {
    throw new Error("purchase_owner_unverified");
  }
  return updated;
}
