import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { billingAccess } from "./fixtures/billingAccess";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/mobile", () => ({ createMobileRequestClient: mocks.createClient }));

import { GET, OPTIONS } from "@/app/api/mobile/v1/account/deletion-preview/route";

const token = "test-token-for-mobile-request";

function request(origin = "capacitor://localhost", authorization?: string) {
  return new Request("https://example.test/api/mobile/v1/account/deletion-preview", {
    headers: { origin, ...(authorization ? { authorization } : {}) },
  });
}

function fakeClient(input: { members?: string[]; status?: string; stripe?: boolean; anonymous?: boolean; trial?: boolean; individual?: boolean } = {}) {
  const members = input.members ?? ["user-1", "user-2"];
  return {
    rpc: vi.fn(async () => ({ data: billingAccess({
      planId: input.individual ? "individual_yearly" : input.status === "active" ? "family_monthly" : "free",
      hasPaidPlan: input.status === "active", canPlan: input.status === "active" || Boolean(input.trial),
      canShare: !input.individual && (input.status === "active" || Boolean(input.trial)),
      trialActive: Boolean(input.trial), canPurchase: !input.trial && input.status !== "active",
    }), error: null })),
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "user-1", is_anonymous: input.anonymous ?? false } }, error: null })) },
    from: vi.fn((table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: table === "profiles"
          ? { household_id: "household-1", display_name: "本人" }
          : { status: input.status ?? "free", current_period_end: null,
            provider: input.stripe ? "stripe" : "none", stripe_customer_id: input.stripe ? "customer-1" : null }, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: members.map((id) => ({ id })), error: null }).then(resolve),
      };
      return chain;
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ACCOUNT_DELETION_ENABLED;
  mocks.createClient.mockReturnValue(fakeClient());
});

afterEach(() => { delete process.env.ACCOUNT_DELETION_TEST_USER_IDS; });

describe("スマホ向け退会前の確認API", () => {
  it("未認証・許可外の出所には家族情報を返さない", async () => {
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request("https://other.example", `Bearer ${token}`))).status).toBe(403);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("無料プランの家族参加者も退会前の影響を確認できる", async () => {
    const response = await GET(request("capacitor://localhost", `Bearer ${token}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({
      version: 1,
      deletionAvailable: false,
      account: { displayName: "本人", isAnonymous: false },
      household: { memberCount: 2, lastMember: false },
      subscription: { active: false, provider: "none" },
    });
    expect(OPTIONS(request()).status).toBe(204);
  });

  it("最後の一人とStripe契約を区別して返す", async () => {
    mocks.createClient.mockReturnValue(fakeClient({ members: ["user-1"], status: "active", stripe: true }));
    const response = await GET(request("capacitor://localhost", `Bearer ${token}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      household: { memberCount: 1, lastMember: true },
      subscription: { active: true, provider: "stripe" },
    });
  });

  it("無料体験と実際の購入済み状態を分けて返す", async () => {
    mocks.createClient.mockReturnValue(fakeClient({ trial: true }));
    const response = await GET(request("capacitor://localhost", `Bearer ${token}`));
    expect(await response.json()).toMatchObject({ subscription: { active: false },
      access: { trialActive: true, canShare: true, canPurchase: false } });
  });

  it("個人契約を家族共有可能として返さない", async () => {
    mocks.createClient.mockReturnValue(fakeClient({ individual: true, status: "active" }));
    const response = await GET(request("capacitor://localhost", `Bearer ${token}`));
    expect(await response.json()).toMatchObject({ subscription: { active: true },
      access: { planId: "individual_yearly", canShare: false, canPlan: true } });
  });

  it("本人が家族の一覧にいない場合は詳細を返さない", async () => {
    mocks.createClient.mockReturnValue(fakeClient({ members: ["user-2"] }));
    expect((await GET(request("capacitor://localhost", `Bearer ${token}`))).status).toBe(503);
  });
  it("許可IDと一致しない利用者にはテスト受付を表示しない", async () => {
    process.env.ACCOUNT_DELETION_TEST_USER_IDS = "550e8400-e29b-41d4-a716-446655440000";
    const response = await GET(request("capacitor://localhost", `Bearer ${token}`));
    expect(await response.json()).toMatchObject({ deletionAvailable: false });
  });

});
