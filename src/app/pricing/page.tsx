import { Home } from "lucide-react";
import Link from "next/link";
import { PricingSection } from "@/components/features/billing/PricingSection";
import { isActiveSubscriptionStatus } from "@/lib/billing/entitlements";
import { getSupabaseServer, isSupabaseConfigured } from "@/lib/supabase/server";
import { getHouseholdAccess } from "@/lib/billing/access";
import { billingPlans, type PaidBillingPlanId } from "@/lib/billing/plans";

export const dynamic = "force-dynamic";

export default async function PricingPage({ searchParams }: { searchParams: Promise<{ required?: string; checkout?: string }> }) {
  const { required, checkout } = await searchParams;
  let isAuthenticated = false;
  let currentPlanId: string | undefined;
  let canManageSubscription = false;
  let canPurchase = false;
  let trialExpiresAt: string | null = null;
  if (isSupabaseConfigured()) {
    const supabase = await getSupabaseServer();
    const { data: { user } } = await supabase.auth.getUser();
    isAuthenticated = Boolean(user && !user.is_anonymous);
    if (user) {
      const { data: profile } = await supabase.from("profiles").select("household_id").eq("id", user.id).maybeSingle();
      if (profile?.household_id) {
        const access = await getHouseholdAccess(supabase);
        canPurchase = access.canPurchase;
        trialExpiresAt = access.trialActive && !access.hasPaidPlan ? access.trialExpiresAt : null;
        const { data: subscription } = await supabase.from("household_billing_access").select("plan_id,status,current_period_end,stripe_customer_id,provider,billing_user_id").eq("household_id", profile.household_id).maybeSingle();
        if (subscription && isActiveSubscriptionStatus(subscription.status, subscription.current_period_end)) {
          currentPlanId = subscription.plan_id;
          canManageSubscription = !user.is_anonymous && subscription.provider === "stripe" && Boolean(subscription.stripe_customer_id)
            && (subscription.billing_user_id ? subscription.billing_user_id === user.id : access.canAccess);
        }
      }
    }
  }
  return (
    <main className="mx-auto min-h-dvh w-full max-w-[560px] px-4 pb-16 pt-5">
      <Link href={isAuthenticated ? "/app" : "/"} className="mb-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-black text-kondate-muted">
        <Home size={18} />
        {isAuthenticated ? "今日画面へ" : "トップへ"}
      </Link>
      {checkout === "success" ? (
        <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold leading-6 text-emerald-900">
          お申し込みを受け付けました。契約状態の反映まで少し時間がかかる場合があります。
        </p>
      ) : null}
      {checkout === "cancelled" ? (
        <p role="status" className="mb-4 rounded-lg border border-kondate-line bg-white p-4 text-sm font-bold leading-6 text-kondate-muted">
          お申し込みを中断しました。料金は発生していません。
        </p>
      ) : null}
      <PricingSection isAuthenticated={isAuthenticated} requiredFeature={required} currentPlanId={currentPlanId} canManageSubscription={canManageSubscription}
        canPurchase={canPurchase} trialExpiresAt={trialExpiresAt} availablePlanIds={billingPlans.filter((plan) => plan.stripePriceEnv && process.env[plan.stripePriceEnv]).map((plan) => plan.id as PaidBillingPlanId)} />
    </main>
  );
}
