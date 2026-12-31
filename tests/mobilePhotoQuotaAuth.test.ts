import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), getUser: vi.fn(), profile: vi.fn(), subscription: vi.fn(), first: vi.fn(), access: vi.fn() }));
vi.mock("@/lib/billing/access", () => ({ getHouseholdAccess: mocks.access }));
vi.mock("@/lib/supabase/mobile", () => ({ createMobileRequestClient: mocks.create }));
import { authorizeMobileRequest } from "@/lib/mobile/request";
import { getMobileContext } from "@/lib/mobile/context";
const user = { id: "photo-user", is_anonymous: false };
const req = () => new Request("https://app.test/api/mobile/v1/recipes/photo-import", { headers: { Authorization: "Bearer test-access-token-1234" } });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue({ canAccess: false });
  mocks.getUser.mockResolvedValue({ data: { user }, error: null });
  mocks.profile.mockResolvedValue({ data: { household_id: "family" }, error: null });
  mocks.subscription.mockResolvedValue({ data: { status: "free", current_period_end: null }, error: null });
  mocks.first.mockResolvedValue({ data: { id: "other-user" }, error: null });
  mocks.create.mockReturnValue({ auth: { getUser: mocks.getUser }, from: (table: string) => ({
    select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; },
    single: mocks.profile, maybeSingle: table === "household_billing_access" ? mocks.subscription : mocks.first,
  }) });
});
describe("写真の予約前認証と既存モバイル認可の分離", () => {
  it("写真の予約前認証では検証済みのユーザーと家族を返す", async () => {
    const auth = await authorizeMobileRequest(req(), null, { requireFamilyAccess: false });
    expect(auth).not.toBeInstanceOf(Response);
    if (auth instanceof Response) throw new Error("認証に失敗");
    expect(auth.userId).toBe(user.id);
    expect(getMobileContext(auth.supabase)?.user.id).toBe(user.id);
    expect(mocks.subscription).not.toHaveBeenCalled();
    expect(mocks.access).not.toHaveBeenCalled();
  });
  it("他のAPIは従来どおり未課金の招待メンバーを拒否する", async () => {
    const auth = await authorizeMobileRequest(req(), null);
    expect(auth).toBeInstanceOf(Response);
    expect((auth as Response).status).toBe(403);
  });
  it("予約前でも無効トークンと家族不明は拒否する", async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    expect((await authorizeMobileRequest(req(), null, { requireFamilyAccess: false }) as Response).status).toBe(401);
    mocks.profile.mockResolvedValueOnce({ data: null, error: null });
    expect((await authorizeMobileRequest(req(), null, { requireFamilyAccess: false }) as Response).status).toBe(403);
  });
});
