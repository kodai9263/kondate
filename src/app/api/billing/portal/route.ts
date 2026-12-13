import { NextResponse } from "next/server";
import { getBillingContext } from "@/lib/billing/context";
import { getAppUrl, getStripe, isMissingStripeCustomerError } from "@/lib/billing/stripe";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { verifyLegacyStripeOwner } from "@/lib/billing/stripeOwner";

export async function POST() {
  let context;
  try {
    context = await getBillingContext();
  } catch (error) {
    const message = error instanceof Error ? error.message : "unauthenticated";
    return NextResponse.json({ error: message }, { status: message === "unauthenticated" ? 401 : 503 });
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("household_subscriptions")
    .select("stripe_customer_id,stripe_subscription_id,billing_user_id")
    .eq("household_id", context.householdId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: "subscription_lookup_failed" }, { status: 500 });
  }
  if (!data?.stripe_customer_id) {
    return NextResponse.json({ error: "stripe_customer_not_found" }, { status: 404 });
  }
  if (data.billing_user_id && data.billing_user_id !== context.userId) {
    return NextResponse.json({ error: "purchase_owner_mismatch" }, { status: 403 });
  }
  if (!data.billing_user_id && !data.stripe_subscription_id) {
    return NextResponse.json({ error: "purchase_owner_unverified" }, { status: 403 });
  }

  const stripe = getStripe();
  let session;
  try {
    if (!data.billing_user_id) {
      await verifyLegacyStripeOwner(stripe, { userId: context.userId, email: context.email,
        emailVerified: context.emailVerified, householdId: context.householdId,
        customerId: data.stripe_customer_id, subscriptionId: data.stripe_subscription_id! });
    }
    session = await stripe.billingPortal.sessions.create({
      customer: data.stripe_customer_id,
      return_url: `${getAppUrl()}/account`,
    });
  } catch (portalError) {
    const code = portalError instanceof Error ? portalError.message : "";
    if (["email_verification_required", "purchase_owner_mismatch", "purchase_owner_unverified"].includes(code)) {
      return NextResponse.json({ error: code }, { status: 403 });
    }
    if (code === "stripe_customer_not_found" || isMissingStripeCustomerError(portalError)) {
      return NextResponse.json({ error: "stripe_customer_not_found" }, { status: 404 });
    }
    console.error("Stripe Customer Portal session creation failed", portalError);
    return NextResponse.json({ error: "portal_failed" }, { status: 502 });
  }

  return NextResponse.json({ url: session.url });
}
