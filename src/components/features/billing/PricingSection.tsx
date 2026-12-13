import { Check, Crown } from "lucide-react";
import { billingPlans, type PaidBillingPlanId } from "@/lib/billing/plans";
import { formatTrialEnd } from "@/lib/billing/freeTrial";
import { CheckoutButton } from "@/components/features/billing/CheckoutButton";
import { PortalButton } from "@/components/features/billing/PortalButton";
import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";

const requiredMessages: Record<string, string> = {
  family_sharing: "家族を招待するには家族プランが必要です。",
  family_access: "この家族グループを複数人で使うには家族プランが必要です。データはそのまま保持されています。",
  trial_expired: "無料体験が終了しました。保存したデータは残っています。継続する場合は個人・家族プランを選んでお申し込みください。体験終了だけでは課金されません。",
  next_week: "無料体験後も献立と買い物をまとめて準備するには、個人・家族プランをご利用ください。保存したデータは残っています。",
};

export function PricingSection({ isAuthenticated = false, requiredFeature, currentPlanId, canManageSubscription = false, canPurchase = false, trialExpiresAt, availablePlanIds }: {
  isAuthenticated?: boolean; requiredFeature?: string; currentPlanId?: string; canManageSubscription?: boolean;
  canPurchase?: boolean; trialExpiresAt?: string | null; availablePlanIds?: PaidBillingPlanId[];
}) {
  return (
    <section className="space-y-4">
      {requiredFeature && requiredMessages[requiredFeature] ? <p role="status" className="border border-kondate-accent bg-[#fff4ef] p-4 text-sm font-black text-kondate-ink">{requiredMessages[requiredFeature]}</p> : null}
      <div className="rounded-lg border border-kondate-line bg-kondate-surface p-4">
        <p className="flex items-center gap-2 text-sm font-black text-kondate-accent">
          <Crown size={17} />
          使い方に合うプラン
        </p>
        <h1 className="mt-2 text-2xl font-black leading-tight">夕飯の迷いと買い物メモ作成を、家族でなくす。</h1>
        <p className="mt-2 text-sm leading-6 text-kondate-muted">
          {isAuthenticated ? "無料体験の期限は、ご自身の画面に表示される終了日時をご確認ください。" : "最初の1か月（登録から30日間）は無料。"}カード登録は不要です。終了後に個人・家族プランの月払い・年払いを選んでお申し込みください。体験終了だけでは課金されません。
        </p>
        <p className="mt-2 text-xs leading-6 text-kondate-muted">個人プランは本人の端末で利用できます。家族プランは1契約で家族全員が利用できます。有料契約のお申し込み後は自動更新です。</p>
        {trialExpiresAt ? <p role="status" className="mt-3 text-sm font-semibold">無料体験中：{formatTrialEnd(trialExpiresAt)}まで（日本時間）。お申し込みは体験終了後にできます。</p> : null}
      </div>

      <div className="grid gap-3">
        {billingPlans.map((plan) => (
          <article
            key={plan.id}
            className={[
              "rounded-lg border bg-kondate-surface p-4",
              plan.highlighted ? "border-kondate-accent" : "border-kondate-line",
            ].join(" ")}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-black">{plan.name}</h2>
                <p className="mt-1 text-sm text-kondate-muted">{plan.id === "free" && isAuthenticated ? "無料体験の期限はアカウントごとに表示しています" : plan.description}</p>
              </div>
              <p className="shrink-0 text-right text-xl font-black text-kondate-accent">{plan.priceLabel}</p>
            </div>
            <ul className="mt-4 space-y-2">
              {plan.features.filter((feature) => !(plan.id === "free" && isAuthenticated && feature.includes("登録から30日間"))).map((feature) => (
                <li key={feature} className="flex gap-2 text-sm">
                  <Check size={17} className="mt-0.5 shrink-0 text-[#4f9f58]" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
            {plan.id !== "free" && currentPlanId === plan.id ? (
              <p className="mt-4 flex min-h-12 w-full items-center justify-center rounded-lg bg-kondate-doneSoft px-4 text-[15px] font-semibold text-kondate-done">現在利用中</p>
            ) : plan.id !== "free" && currentPlanId ? (
              <p className="mt-4 flex min-h-12 w-full items-center justify-center rounded-lg border border-kondate-line px-4 text-center text-sm text-kondate-muted">{canManageSubscription ? "契約内容は契約管理で確認" : "契約内容は契約者に確認"}</p>
            ) : plan.id !== "free" && isAuthenticated && trialExpiresAt ? (
              <Link href="/app" className={buttonClass({ variant: "secondary", fullWidth: true, className: "mt-4" })}>無料体験を続ける</Link>
            ) : plan.id !== "free" && isAuthenticated && !canPurchase ? (
              <p className="mt-4 text-sm text-kondate-muted">お申し込みは利用権限のある登録済みアカウントから行ってください。</p>
            ) : plan.id !== "free" && isAuthenticated && availablePlanIds && !availablePlanIds.includes(plan.id) ? (
              <p className="mt-4 text-sm text-kondate-muted">このプランのお申し込みは準備中です。</p>
            ) : plan.id !== "free" && isAuthenticated ? (
              <CheckoutButton planId={plan.id}>{plan.id.endsWith("yearly") ? "年払いで申し込む" : "月払いで申し込む"}</CheckoutButton>
            ) : (
              <Link href={isAuthenticated ? "/app" : "/signup"} className={buttonClass({ variant: plan.id === "free" ? "secondary" : "primary", fullWidth: true, className: "mt-4 px-4" })}>
                {plan.id === "free" ? "無料で使い始める" : "ログインして申し込む"}
              </Link>
            )}
          </article>
        ))}
      </div>

      {currentPlanId && canManageSubscription ? <div className="rounded-lg border border-kondate-line bg-kondate-surface p-4">
        <h2 className="mb-2 text-base font-black">すでに契約している方</h2>
        <PortalButton />
      </div> : null}
    </section>
  );
}
