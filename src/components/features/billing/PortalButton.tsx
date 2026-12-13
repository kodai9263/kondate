"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";

const portalErrorMessages: Record<string, string> = {
  unauthenticated: "ログインしてからもう一度お試しください。",
  email_verification_required: "契約管理にはメールアドレスの確認が必要です。確認メールから手続きを完了してください。",
  purchase_owner_mismatch: "契約したご本人のアカウントでログインしてください。確認できない場合はサポートへお問い合わせください。",
  purchase_owner_unverified: "契約者を確認できませんでした。サポートへお問い合わせください。",
  stripe_customer_not_found: "契約情報を確認できませんでした。サポートへお問い合わせください。",
  portal_failed: "契約管理画面を開けませんでした。時間をおいてもう一度お試しください。",
};

export function PortalButton() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openPortal() {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/billing/portal", { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!response.ok || !payload.url) {
        throw new Error(portalErrorMessages[payload.error ?? "portal_failed"] ?? portalErrorMessages.portal_failed);
      }
      window.location.assign(payload.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "portal_failed");
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button variant="secondary" fullWidth disabled={loading} onClick={openPortal}>
        {loading ? "管理画面を準備中" : "支払い・解約を管理"}
      </Button>
      {error ? <p className="text-xs text-kondate-alert">{error}</p> : null}
    </div>
  );
}
