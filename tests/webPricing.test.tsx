import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.stubGlobal("React", React);
import { PricingSection } from "@/components/features/billing/PricingSection";

describe("料金と無料体験の案内", () => {
  it("新規登録の30日無料と個人・家族の月年料金を表示する", () => {
    const html = renderToStaticMarkup(<PricingSection />);
    for (const text of ["登録から30日間", "月300円", "年3,000円", "月480円", "年4,800円", "カード登録は不要", "体験終了だけでは課金されません"]) expect(html).toContain(text);
  });
  it("無料体験中も本人には購入ボタンと即時課金の説明を表示する", () => {
    const html = renderToStaticMarkup(<PricingSection isAuthenticated canPurchase trialExpiresAt="2027-01-12T00:00:00.000Z" />);
    expect(html).toContain("体験を続けるか、有料プランへ切り替えるか");
    expect(html).toContain("購入を確定すると、その時点から料金が発生します");
    expect(html).toContain("年払いで申し込む");
    expect(html).toContain("月払いで申し込む");
    expect(html).not.toContain("登録から30日間");
  });
  it("期間終了後は月払い・年払いを選べる", () => {
    const html = renderToStaticMarkup(<PricingSection isAuthenticated canPurchase />);
    expect(html).toContain("年払いで申し込む");
    expect(html).toContain("月払いで申し込む");
  });
  it.each([true, false])("契約中は切替を案内せず管理権限に合う確認先を表示する（管理可能=%s）", canManageSubscription => {
    const html = renderToStaticMarkup(<PricingSection isAuthenticated currentPlanId="family_monthly" canManageSubscription={canManageSubscription} />);
    expect(html).toContain(canManageSubscription ? "契約内容は契約管理で確認" : "契約内容は契約者に確認");
    expect(html).not.toContain("プラン変更");
    expect(html).not.toContain("年払いで申し込む");
    expect(html).not.toContain("月払いで申し込む");
  });
  it("外部商品を設定するまでは申し込みを表示しない", () => {
    const html = renderToStaticMarkup(<PricingSection isAuthenticated canPurchase availablePlanIds={[]} />);
    expect(html).toContain("準備中");
    expect(html).not.toContain("年払いで申し込む");
  });
});

it("無料体験中の招待メンバーには購入を案内しない", () => {
  const html = renderToStaticMarkup(<PricingSection isAuthenticated canPurchase={false} trialExpiresAt="2027-01-12T00:00:00.000Z" />);
  expect(html).not.toContain("月払いで申し込む");
  expect(html).toContain("利用権限のある登録済みアカウント");
});
