import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ access: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/billing/firstWeek.server", () => ({ getFirstWeekAccess: mocks.access }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import { saveTodayServings } from "@/app/app/actions";

const input = { date: "2027-01-02", familySize: { adultCount: 2, childCount: 1 } };

beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2027-01-02T10:00:00Z"));
  mocks.access.mockResolvedValue({ canPlan: true, paid: true, trial: null, supabase: { rpc: mocks.rpc } });
  mocks.rpc.mockResolvedValue({ data: { defaultFamilySize: { adultCount: 2, childCount: 3 }, override: input.familySize }, error: null });
});
afterEach(() => vi.useRealTimers());

describe("今日の人数のWeb保存", () => {
  it("保存後に今日と買い物の表示を更新する", async () => {
    expect(await saveTodayServings(input)).toMatchObject({ ok: true, state: { familySize: input.familySize, servings: 2.6 } });
    expect(mocks.revalidate.mock.calls).toEqual([["/app"], ["/app/shopping"]]);
    expect(mocks.rpc).toHaveBeenCalledWith("save_today_dinner_servings", { target_date: "2027-01-02", adults: 2, children: 1 });
  });
  it("不正な人数と前日の画面からの保存を拒否する", async () => {
    expect((await saveTodayServings({ ...input, familySize: { adultCount: 2, childCount: 0.5 } })).ok).toBe(false);
    expect((await saveTodayServings({ ...input, date: "2027-01-01" })).error).toContain("日付が変わりました");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("未認証・利用終了・初期設定未完了では保存しない", async () => {
    mocks.access.mockRejectedValueOnce(new Error("first_week_auth_required"));
    expect((await saveTodayServings(input)).ok).toBe(false);
    mocks.access.mockResolvedValueOnce({ canPlan: false, paid: false });
    expect((await saveTodayServings(input)).ok).toBe(false);
    mocks.access.mockResolvedValueOnce({ canPlan: true, paid: false, trial: null });
    expect((await saveTodayServings(input)).ok).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("保存失敗と日付切り替わりを成功扱いにしない", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
    expect((await saveTodayServings(input)).ok).toBe(false);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "dinner_date_changed" } });
    expect((await saveTodayServings(input)).error).toContain("日付が変わりました");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
