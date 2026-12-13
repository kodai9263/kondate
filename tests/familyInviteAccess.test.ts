import { beforeEach, describe, expect, it, vi } from "vitest";
import { billingAccess } from "./fixtures/billingAccess";

const mocks = vi.hoisted(() => ({ access: vi.fn(), insert: vi.fn(), user: { id: "user", is_anonymous: false } }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("@/lib/billing/access", () => ({ getHouseholdAccess: mocks.access }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: async () => ({
  auth: { getUser: async () => ({ data: { user: mocks.user } }) },
  from: () => {
    const query = { select: () => query, eq: () => query, insert: mocks.insert,
      single: async () => ({ data: { household_id: "home" }, error: null }) };
    return query;
  },
}) }));
import { createFamilyInvite } from "@/app/account/actions";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.is_anonymous = false;
  mocks.access.mockResolvedValue(billingAccess());
  mocks.insert.mockReturnValue({ select: () => ({ single: async () => ({ data: { invite_token: "invite" }, error: null }) }) });
});

describe("Webの家族招待権限", () => {
  it("個人の有料契約では招待を作らない", async () => {
    mocks.access.mockResolvedValue(billingAccess({ planId: "individual_yearly", hasPaidPlan: true, canPlan: true }));
    await expect(createFamilyInvite()).rejects.toThrow("redirect:/pricing?required=family_sharing");
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("30日体験中は購入していなくても招待を作れる", async () => {
    mocks.access.mockResolvedValue(billingAccess({ canPlan: true, canShare: true, trialActive: true }));
    await expect(createFamilyInvite()).rejects.toThrow("redirect:/account?success=invite&invite=invite");
    expect(mocks.insert).toHaveBeenCalledWith({ household_id: "home", created_by: "user" });
  });
  it("体験が終了すると共有権限を引き継がない", async () => {
    await expect(createFamilyInvite()).rejects.toThrow("redirect:/pricing?required=family_sharing");
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("匿名参加者は別の家族を招待しない", async () => {
    mocks.user.is_anonymous = true;
    await expect(createFamilyInvite()).rejects.toThrow("redirect:/account?error=registered");
    expect(mocks.access).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("利用権限の取得失敗時は招待を作らない", async () => {
    mocks.access.mockRejectedValue(new Error("household_access_unavailable"));
    await expect(createFamilyInvite()).rejects.toThrow("household_access_unavailable");
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
