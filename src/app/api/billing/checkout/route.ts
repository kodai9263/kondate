import { NextResponse } from "next/server";
import { z } from "zod";
import { getBillingContext } from "@/lib/billing/context";
import { isActiveSubscriptionStatus } from "@/lib/billing/entitlements";
import { getPaidPlan, paidPlanIds } from "@/lib/billing/plans";
import { getAppUrl, getStripe, isMissingStripeCustomerError } from "@/lib/billing/stripe";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const checkoutSchema = z.object({
  planId: z.enum(paidPlanIds),
});

export async function POST(request: Request) {
  const parsed = checkoutSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  let context;
  try {
    context = await getBillingContext();
  } catch (error) {
    const message = error instanceof Error ? error.message : "unauthenticated";
    return NextResponse.json({ error: message }, { status: message === "unauthenticated" ? 401 : 503 });
  }

  if (context.access.hasPaidPlan) return NextResponse.json({ error: "subscription_already_active" }, { status: 409 });
  if (context.access.trialActive) return NextResponse.json({ error: "trial_active" }, { status: 403 });
  if (!context.access.canPurchase) return NextResponse.json({ error: "purchase_not_allowed" }, { status: 403 });

  const plan = getPaidPlan(parsed.data.planId);
  const priceId = process.env[plan.stripePriceEnv!];
  if (!priceId) {
    return NextResponse.json({ error: "stripe_price_not_configured" }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  const { data: existingSubscription, error: subscriptionError } = await supabase
    .from("household_billing_access")
    .select("stripe_customer_id,status,current_period_end")
    .eq("household_id", context.householdId)
    .maybeSingle();
  if (subscriptionError) return NextResponse.json({ error: "billing_unavailable" }, { status: 503 });
  if (existingSubscription && isActiveSubscriptionStatus(existingSubscription.status, existingSubscription.current_period_end)) {
    return NextResponse.json({ error: "subscription_already_active" }, { status: 409 });
  }

  const appUrl = getAppUrl();
  const stripe = getStripe();
  // 連打や通信再送による、同じ申し込みの重複作成を抑える。
  const requestWindow = Math.floor(Date.now() / (5 * 60 * 1000));
  const createSession = (customerId?: string | null) =>
    stripe.checkout.sessions.create({
      mode: "subscription",
      ...(customerId ? { customer: customerId } : { customer_email: context.email }),
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${appUrl}/pricing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/pricing?checkout=cancelled`,
      allow_promotion_codes: true,
      client_reference_id: context.householdId,
      metadata: {
        household_id: context.householdId,
        plan_id: parsed.data.planId,
        user_id: context.userId,
      },
      subscription_data: {
        metadata: {
          household_id: context.householdId,
          plan_id: parsed.data.planId,
          user_id: context.userId,
        },
      },
    }, { idempotencyKey: `checkout:${context.householdId}:${parsed.data.planId}:${requestWindow}:${customerId ? "customer" : "email"}` });

  let session;
  try {
    session = await createSession(existingSubscription?.stripe_customer_id);
  } catch (error) {
    if (existingSubscription?.stripe_customer_id && isMissingStripeCustomerError(error)) {
      try {
        session = await createSession();
      } catch (retryError) {
        console.error("Stripe Checkout session retry failed", retryError);
        return NextResponse.json({ error: "checkout_failed" }, { status: 502 });
      }
    } else {
      console.error("Stripe Checkout session creation failed", error);
      return NextResponse.json({ error: "checkout_failed" }, { status: 502 });
    }
  }

  return NextResponse.json({ url: session.url });
}
