import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ identity: vi.fn(), account: vi.fn(), persist: vi.fn(), verify: vi.fn(), access: vi.fn() }));
vi.mock("@/lib/billing/apple/service", () => ({ applePurchaseIdentity: mock.identity, purchaseAccount: mock.account, persistAppleTransaction: mock.persist }));
vi.mock("@/lib/billing/apple/verification", () => ({ verifyAppleTransaction: mock.verify }));
vi.mock("@/lib/billing/access", () => ({ getHouseholdAccess: mock.access }));
import { GET, POST, OPTIONS } from "@/app/api/mobile/v1/billing/apple/route";

const trialAccess = { planId: "free", hasPaidPlan: false, canPlan: true, canShare: true, canAccess: true,
  canPurchase: true, trialActive: true, trialExpiresAt: "2027-01-15T00:00:00.000Z", billingUserId: null };
const request = (body?: unknown, version: string | null = "2") => new Request("https://example.test/api/mobile/v1/billing/apple", {
  headers: { Authorization: "Bearer test-access-token-123456", Origin: "capacitor://localhost", ...(version ? { "X-Kondate-Billing-Version": version } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
  ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
});

beforeEach(() => {
  vi.resetAllMocks();
  const client = { from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { provider: "none" }, error: null }) }) }) }) };
  mock.identity.mockResolvedValue({ userId: "owner", householdId: "home", client });
  mock.account.mockResolvedValue({ token: "owner-token", sandbox_enabled: false });
  mock.access.mockResolvedValue(trialAccess);
  mock.verify.mockResolvedValue({ transaction_id: "1234", plan_id: "individual_monthly" });
  mock.persist.mockResolvedValue(undefined);
});

describe("Apple課金APIの無料体験と購入済み権限", () => {
  it("新版は体験中でも購入済みにはせず、購入可否と終了日を返す", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ active: false, planId: "free", canPurchase: true,
      trialActive: true, trialExpiresAt: trialAccess.trialExpiresAt, appAccountToken: "owner-token" });
  });

  it.each([null, "1"])("旧版（version=%s）の体験中は既存の購入前ガードを有効にする", async version => {
    const response = await GET(request(undefined, version));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ active: true, planId: "free", canPurchase: true,
      trialActive: true, provider: "none", appAccountToken: "owner-token" });
  });

  it.each([null, "2"])("version=%sでも有料契約は購入済みのまま返す", async version => {
    mock.access.mockResolvedValue({ ...trialAccess, planId: "family_monthly", hasPaidPlan: true, canPurchase: false, trialActive: false });
    const response = await GET(request(undefined, version));
    expect(await response.json()).toMatchObject({ active: true, planId: "family_monthly", canPurchase: false });
  });

  it("旧版でも無料体験終了後は新規購入を止めない", async () => {
    mock.access.mockResolvedValue({ ...trialAccess, canPlan: false, canShare: false, canPurchase: true, trialActive: false });
    const response = await GET(request(undefined, null));
    expect(await response.json()).toMatchObject({ active: false, canPurchase: true, trialActive: false });
  });

  it("新版の購入確認ヘッダーをCORSで許可する", () => {
    const response = OPTIONS(new Request("https://example.test/api/mobile/v1/billing/apple", {
      method: "OPTIONS", headers: { Origin: "capacitor://localhost", "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization,x-kondate-billing-version" },
    }));
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Headers")?.toLowerCase()).toContain("x-kondate-billing-version");
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe("GET, POST, OPTIONS");
  });

  it("体験終了後も購入可能な状態を返す", async () => {
    mock.access.mockResolvedValue({ ...trialAccess, canPlan: false, canShare: false, canPurchase: true, trialActive: false });
    const response = await GET(request());
    expect(await response.json()).toMatchObject({ active: false, canPurchase: true, trialActive: false });
  });

  it("個人購入済み状態を家族プランに置き換えない", async () => {
    mock.access.mockResolvedValue({ ...trialAccess, planId: "individual_yearly", hasPaidPlan: true, canPurchase: false, canShare: false, trialActive: false });
    const response = await GET(request());
    expect(await response.json()).toMatchObject({ active: true, planId: "individual_yearly", canPurchase: false });
  });

  it("新規購入不可でも署名と本人照合を経た既存購入は復元できる", async () => {
    mock.access.mockResolvedValue({ ...trialAccess, planId: "individual_monthly", hasPaidPlan: true, canPurchase: false, canShare: false, trialActive: false });
    const response = await POST(request({ signedTransaction: "verified-jws" }));
    expect(response.status).toBe(200);
    expect(mock.verify).toHaveBeenCalledWith("verified-jws");
    expect(mock.persist).toHaveBeenCalledWith({ transaction_id: "1234", plan_id: "individual_monthly" }, expect.objectContaining({ userId: "owner", householdId: "home" }));
    expect(await response.json()).toEqual({ saved: true, transactionId: "1234", active: true, planId: "individual_monthly" });
  });

  it.each([null, "2"])("version=%sでも無料体験中の復元を拒否せず実際の購入済み状態を返す", async version => {
    // 失効した既存取引の保存に成功しても、体験中という理由で購入済みにはしない。
    const response = await POST(request({ signedTransaction: "expired-jws" }, version));
    expect(response.status).toBe(200);
    expect(mock.verify).toHaveBeenCalledWith("expired-jws");
    expect(mock.persist).toHaveBeenCalledOnce();
    expect(await response.json()).toEqual({ saved: true, transactionId: "1234", active: false, planId: "free" });
  });

  it("署名や所有者の検証失敗を保存成功として返さない", async () => {
    mock.persist.mockRejectedValue(new Error("purchase_owner_mismatch"));
    const response = await POST(request({ signedTransaction: "other-owner-jws" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "purchase_owner_mismatch" });
  });

  it("利用権の取得に失敗したら購入可能と推測しない", async () => {
    mock.access.mockRejectedValue(new Error("household_access_unavailable"));
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "billing_unavailable" });
    expect(mock.account).not.toHaveBeenCalled();
  });
});
