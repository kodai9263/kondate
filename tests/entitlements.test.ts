import { describe, expect, it } from "vitest";
import { getEntitlements, isActiveSubscriptionStatus } from "@/lib/billing/entitlements";

describe("契約状態と表示用の利用権限", () => {
  it("activeやtrialingを有効扱いにする", () => {
    expect(isActiveSubscriptionStatus("active")).toBe(true);
    expect(isActiveSubscriptionStatus("trialing")).toBe(true);
  });
  it("期限切れとチェックアウト完了だけの状態を無効扱いにする", () => {
    expect(isActiveSubscriptionStatus("active", "2000-01-01T00:00:00.000Z")).toBe(false);
    expect(isActiveSubscriptionStatus("checkout_completed")).toBe(false);
  });
  it("個人利用では献立と端末同期だけを開放する", () => {
    const features = getEntitlements({ canAccess: true, canPlan: true, canShare: false });
    expect(features.family_sharing).toBe(false);
    expect(features.shopping_sync).toBe(true);
    expect(features.unlimited_nutrition_plans).toBe(true);
  });
  it("共有権限がある体験と家族プランでは家族共有を表示する", () => {
    expect(getEntitlements({ canAccess: true, canPlan: true, canShare: true }).family_sharing).toBe(true);
  });
  it("体験終了後も本人のレシピ保存は維持する", () => {
    const features = getEntitlements({ canAccess: true, canPlan: false, canShare: false });
    expect(features.unlimited_custom_recipes).toBe(true);
    expect(features.unlimited_nutrition_plans).toBe(false);
  });
  it("アクセスを失った家族には機能を開放しない", () => {
    expect(Object.values(getEntitlements({ canAccess: false, canPlan: true, canShare: true }))).not.toContain(true);
  });
});
