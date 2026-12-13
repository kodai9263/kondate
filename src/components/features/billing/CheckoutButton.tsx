"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import type { BillingPlanId } from "@/lib/billing/plans";

type CheckoutButtonProps = {
  planId: Exclude<BillingPlanId, "free">;
  children: React.ReactNode;
};

const checkoutErrorMessages: Record<string, string> = {
  unauthenticated: "ログインしてからもう一度お試しください。",
  profile_not_found: "家族情報を確認してからもう一度お試しください。",
  subscription_already_active: "すでに有料プランを利用しています。契約内容は契約管理でご確認ください。",
  trial_active: "無料体験中です。体験終了後にプランを選んでお申し込みください。",
  purchase_not_allowed: "このアカウントでは購入できません。契約者に確認してください。",
  stripe_price_not_configured: "このプランは準備中です。しばらくお待ちください。",
  checkout_failed: "決済画面を開けませんでした。時間をおいてもう一度お試しください。",
};

export function CheckoutButton({ planId, children }: CheckoutButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startCheckout() {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ planId }),
      });
      const payload = (await response.json().catch(() => ({}))) as { url?: string; error?: string };

      if (!response.ok || !payload.url) {
        throw new Error(checkoutErrorMessages[payload.error ?? "checkout_failed"] ?? checkoutErrorMessages.checkout_failed);
      }

      window.location.assign(payload.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "checkout_failed");
      setLoading(false);
    }
  }

  return (
    <div className="mt-4 space-y-2">
      <Button fullWidth disabled={loading} onClick={startCheckout}>
        {loading ? "Checkoutを準備中" : children}
      </Button>
      {error ? <p className="text-xs text-kondate-alert">{error}</p> : null}
    </div>
  );
}
