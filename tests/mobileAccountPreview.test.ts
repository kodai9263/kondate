import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAccountPreview } from "../mobile/src/account";

const preview = { version: 1, account: { displayName: "テスト", isAnonymous: false }, household: { memberCount: 1, lastMember: true },
  subscription: { active: true, status: "active", provider: "apple" },
  access: { planId: "individual_monthly", hasPaidPlan: true, canPlan: true, canShare: false, canAccess: true,
    canPurchase: false, trialActive: false, trialExpiresAt: null, billingUserId: "owner" } };
afterEach(() => vi.unstubAllGlobals());

describe("モバイルの契約表示データ", () => {
  it("個人契約の購入済みと家族共有不可を別々に保持する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview)));
    expect(await loadAccountPreview("token")).toMatchObject({ subscription: { active: true }, access: { canShare: false, planId: "individual_monthly" } });
  });
  it("新しい無料体験は購入なしで共有可能と読み取る", async () => {
    const trial = { ...preview, subscription: { active: false, status: "free", provider: "none" }, access: { ...preview.access,
      planId: "free", hasPaidPlan: false, canShare: true, trialActive: true, trialExpiresAt: "2027-01-15T00:00:00.000Z" } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(trial)));
    expect(await loadAccountPreview("token")).toMatchObject({ subscription: { active: false }, access: { canShare: true, trialActive: true } });
  });
  it("共有可否が欠けた応答は有料かどうかから補完せず拒否する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...preview, access: { ...preview.access, canShare: undefined } })));
    await expect(loadAccountPreview("token")).rejects.toThrow("アカウント情報の形式");
  });
});
