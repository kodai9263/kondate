import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.stubGlobal("React", React);
vi.mock("../mobile/src/purchases", () => ({ purchasesAvailable: () => true }));
import { ApplePurchaseCard } from "../mobile/src/MobilePurchases";
import type { HouseholdAccess } from "../mobile/src/account";
const access: HouseholdAccess = { planId: "free", hasPaidPlan: false, canPlan: false, canShare: false, canAccess: true,
  canPurchase: true, trialActive: false, trialExpiresAt: "2026-11-01T00:00:00.000Z", billingUserId: null };
const purchase = { products: [
  { id: "app.kyounogohan.mobile.individual.monthly", name: "個人プラン（月額）", price: "¥300" },
  { id: "app.kyounogohan.mobile.individual.yearly", name: "個人プラン（年額）", price: "¥3,000" },
  { id: "app.kyounogohan.mobile.family.monthly", name: "家族プラン（月額）", price: "¥480" },
  { id: "app.kyounogohan.mobile.family.yearly", name: "家族プラン（年額）", price: "¥4,800" },
], busy: false, message: "", error: "", act: vi.fn(), manage: vi.fn(), refreshPrices: vi.fn() };
describe("個人・家族プラン購入画面", () => {
  it("Appleの価格・期間・復元・解約・規約を表示する", () => {
    const html = renderToStaticMarkup(<ApplePurchaseCard purchase={purchase} access={access} active={false} anonymous={false} online />);
    for (const text of ["個人プラン（月額）", "個人プラン（年額）", "家族プラン（月額）", "家族プラン（年額）", "月額 ¥300", "年額 ¥3,000", "月額 ¥480", "年額 ¥4,800", "1か月", "1年間", "購入を復元", "契約を管理", "自動更新", "利用規約", "プライバシーポリシー"]) expect(html).toContain(text);
    // 指定時だけ、実際のコンポーネントを画像確認用に書き出す。
    if (process.env.PURCHASE_PREVIEW_DIR) {
      mkdirSync(process.env.PURCHASE_PREVIEW_DIR, { recursive: true });
      const css = readFileSync("mobile/src/style.css", "utf8");
      writeFileSync(`${process.env.PURCHASE_PREVIEW_DIR}/index.html`, `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>購入画面の表示確認</title><style>${css}</style><body><main style="max-width:390px;margin:auto;padding:20px">${html}</main></body></html>`);
    }
  });
  it("Appleが返した通貨をそのまま表示し、円に置き換えない", () => {
    const html = renderToStaticMarkup(<ApplePurchaseCard purchase={{ ...purchase, products: [{ id: "monthly", name: "月額", price: "$2.99" }] }} access={access} active={false} anonymous={false} online />);
    expect(html).toContain("$2.99");
    expect(html).not.toContain("¥480");
  });
  it("利用中は購入ボタンを出さず復元を残す", () => {
    const html = renderToStaticMarkup(<ApplePurchaseCard purchase={purchase} access={{ ...access, hasPaidPlan: true, canPurchase: false, planId: "individual_monthly" }} active anonymous={false} online />);
    expect(html).not.toContain("で購入"); expect(html).toContain("購入を復元");
    expect(html).toContain("個人プランを利用中"); expect(html).toContain("契約を管理・プラン変更");
  });
  it("オフラインでは購入・復元・管理を無効にする", () => {
    const html = renderToStaticMarkup(<ApplePurchaseCard purchase={purchase} access={access} active={false} anonymous={false} online={false} />);
    expect(html.match(/disabled=""/g)).toHaveLength(7);
  });
  it("日本のテスト環境ではドルを請求額に見せず通常価格を案内する", () => {
    const preview = { ...purchase, products: purchase.products.map((product, index) => ({ ...product, price: index ? "$29.99" : "$2.99", currency: "USD", storefront: "USA", deviceRegion: "JP", testEnvironment: true })) };
    const html = renderToStaticMarkup(<ApplePurchaseCard purchase={preview} access={access} active={false} anonymous={false} online />);
    expect(html).toContain("月額 480円"); expect(html).toContain("年額 4,800円");
    expect(html).toContain("月額 300円"); expect(html).toContain("年額 3,000円");
    expect(html).toContain("日本での通常価格"); expect(html).toContain("Appleで確認");
    expect(html).not.toContain("$2.99"); expect(html).not.toContain("$29.99");
    if (process.env.PURCHASE_PREVIEW_DIR) {
      const css = readFileSync("mobile/src/style.css", "utf8");
      writeFileSync(`${process.env.PURCHASE_PREVIEW_DIR}/japan-test.html`, `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>家族プラン</title><style>${css}</style><body><main style="max-width:390px;margin:auto;padding:20px">${html}</main></body></html>`);
    }
  });

  it("無料体験中も本人には購入と復元を表示し、即時課金を案内する", () => {
    const html = renderToStaticMarkup(<ApplePurchaseCard purchase={purchase} active={false} anonymous={false} online
      access={{ ...access, canPurchase: true, canPlan: true, canShare: true, trialActive: true, trialExpiresAt: "2027-01-15T00:00:00.000Z" }} />);
    expect(html).toContain("無料体験中"); expect(html).toContain("2027/1/15");
    expect(html).toContain("購入を確定すると、その時点から料金が発生します"); expect(html).toContain("体験終了だけでの自動課金はありません");
    expect(html).toContain("で購入"); expect(html).toContain("価格を再確認");
    expect(html).toContain("購入を復元");
  });

  it("新規契約できない家族メンバーには購入ボタンを出さない", () => {
    const html = renderToStaticMarkup(<ApplePurchaseCard purchase={purchase} access={{ ...access, canPurchase: false, canAccess: false }} active={false} anonymous={false} online />);
    expect(html).not.toContain("で購入"); expect(html).toContain("家族の契約者に確認");
  });

  it("Appleから未取得の商品は固定価格で購入できるように表示しない", () => {
    const html = renderToStaticMarkup(<ApplePurchaseCard purchase={{ ...purchase, products: [] }} access={access} active={false} anonymous={false} online />);
    expect(html).not.toContain("で購入"); expect(html).toContain("Appleの価格を確認しています");
  });

});
