import { describe, expect, it, vi } from "vitest";
import { getHouseholdAccess } from "@/lib/billing/access";
import { billingAccess } from "./fixtures/billingAccess";

function client(data: unknown, error: unknown = null) {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  return { rpc, client: { rpc } as unknown as Parameters<typeof getHouseholdAccess>[0] };
}

describe("DBの利用権限取得", () => {
  it("個人の有料状態から家族共有を補完しない", async () => {
    const value = billingAccess({ planId: "individual_monthly", hasPaidPlan: true, canPlan: true, canPurchase: false,
      billingUserId: "10000000-0000-4000-8000-000000000001" });
    const fake = client(value);
    expect(await getHouseholdAccess(fake.client)).toEqual(value);
    expect(fake.rpc).toHaveBeenCalledWith("get_household_access");
  });

  it("30日体験を購入済みに変換せず、共有権限を受け取る", async () => {
    const value = billingAccess({ canPlan: true, canShare: true, canPurchase: false,
      trialActive: true, trialExpiresAt: "2027-01-12T01:00:00+00:00" });
    expect(await getHouseholdAccess(client(value).client)).toEqual(value);
  });

  it.each([null, {}, { ...billingAccess(), canAccess: "true" }, { ...billingAccess(), planId: "unknown" },
    { ...billingAccess(), trialExpiresAt: "invalid" }])("不完全な結果に利用権限を与えない (%j)", async (data) => {
    await expect(getHouseholdAccess(client(data).client)).rejects.toThrow("household_access_unavailable");
  });

  it("RPCの失敗を無料や有料として扱わない", async () => {
    await expect(getHouseholdAccess(client(billingAccess(), { message: "unavailable" }).client))
      .rejects.toThrow("household_access_unavailable");
  });
});
