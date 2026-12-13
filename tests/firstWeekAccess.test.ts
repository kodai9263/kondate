import { beforeEach, describe, expect, it, vi } from "vitest";
import { billingAccess } from "./fixtures/billingAccess";
import type { HouseholdAccess } from "@/lib/billing/access";
const mock = vi.hoisted(() => ({ anonymous: false, access: null as HouseholdAccess | null,
  accessError: null as unknown, trialError: null as unknown,
  freeTrial: null as { started_at: string; expires_at: string } | null }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "user", is_anonymous: mock.anonymous } }, error: null }) },
  rpc: async () => ({ data: mock.access, error: mock.accessError }),
  from: (table: string) => {
    const result = () => table === "profiles" ? { data: { household_id: "home" }, error: null }
      : table === "household_free_trials" ? { data: mock.freeTrial, error: mock.trialError }
      : { data: { selected_start: "2026-12-13", start_date: "2026-12-13", allergies_confirmed_at: null }, error: mock.trialError };
    const query = { select: () => query, eq: () => query, single: async () => result(), maybeSingle: async () => result() };
    return query;
  },
}) }));
import { getFirstWeekAccess } from "@/lib/billing/firstWeek.server";
beforeEach(() => {
  mock.anonymous = false; mock.access = billingAccess(); mock.accessError = null;
  mock.trialError = null; mock.freeTrial = null;
});

describe("献立と買い物の利用権限", () => {
  it("状態取得に失敗した場合、有料や無料体験を付与しない", async () => {
    mock.trialError = { message: "missing migration" };
    await expect(getFirstWeekAccess()).rejects.toThrow("first_week_access_unavailable");
  });
  it("権限取得失敗時は期限だけから利用を許可しない", async () => {
    mock.accessError = { message: "missing RPC" };
    await expect(getFirstWeekAccess()).rejects.toThrow("household_access_unavailable");
  });
  it("有効な家族プランでは匿名参加者が引き続き使える", async () => {
    mock.anonymous = true;
    mock.access = billingAccess({ planId: "family_monthly", hasPaidPlan: true, canPlan: true, canShare: true });
    expect((await getFirstWeekAccess()).paid).toBe(true);
  });
  it("30日体験の匿名参加者も購入なしで献立を使える", async () => {
    mock.anonymous = true;
    mock.access = billingAccess({ canPlan: true, canShare: true, trialActive: true, canPurchase: false });
    expect(await getFirstWeekAccess()).toMatchObject({ paid: false, canPlan: true, canShare: true, trialActive: true });
  });
  it("個人契約の本人は献立だけを継続利用できる", async () => {
    mock.access = billingAccess({ planId: "individual_yearly", hasPaidPlan: true, canPlan: true });
    expect(await getFirstWeekAccess()).toMatchObject({ paid: true, canPlan: true, canShare: false });
  });
  it("個人契約の他メンバーは世帯に有料契約があっても利用不可", async () => {
    mock.access = billingAccess({ planId: "individual_monthly", hasPaidPlan: true, canAccess: false });
    await expect(getFirstWeekAccess()).rejects.toThrow("family_access_required");
  });
  it("期限切れの無料体験は停止し、本人の保存済みデータ閲覧は維持する", async () => {
    mock.freeTrial = { started_at: "2000-01-01T00:00:00Z", expires_at: "2000-01-31T00:00:00Z" };
    expect(await getFirstWeekAccess()).toMatchObject({ paid: false, canPlan: false, trialActive: false });
  });
  it("期限切れの匿名参加者に新しい無料体験を付与しない", async () => {
    mock.anonymous = true; mock.access = billingAccess({ canAccess: false });
    await expect(getFirstWeekAccess()).rejects.toThrow("family_access_required");
  });
});
