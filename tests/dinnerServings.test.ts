import { describe, expect, it, vi } from "vitest";
import { resolveDinnerServingState } from "../shared/dinnerServings";
import { currentDinnerDate, dinnerServingInputSchema, getDinnerServingOverrides } from "@/lib/family/dinnerServings.server";

describe("普段の家族人数と今日だけの変更", () => {
  const normal = { adultCount: 2, childCount: 3 };

  it("変更しなければ現在の家族設定と買い物と同じ人数を使う", () => {
    expect(resolveDinnerServingState(normal)).toEqual({ defaultFamilySize: normal, familySize: normal, override: null, servings: 4 });
    expect(resolveDinnerServingState({ adultCount: 1, childCount: 0 }).servings).toBe(1);
  });

  it("子どもが一人減った日の必要量は切り上げずに減らす", () => {
    expect(resolveDinnerServingState(normal, { adultCount: 2, childCount: 2 })).toMatchObject({
      familySize: { adultCount: 2, childCount: 2 }, override: { adultCount: 2, childCount: 2 }, servings: 3.2,
    });
    expect(normal).toEqual({ adultCount: 2, childCount: 3 });
  });

  it("普段と同じ人数を選ぶか解除したときは通常設定に戻す", () => {
    expect(resolveDinnerServingState(normal, normal)).toEqual(resolveDinnerServingState(normal));
    expect(resolveDinnerServingState(normal, null)).toEqual(resolveDinnerServingState(normal));
  });

  it("日本時間の日付境界を使い、UTCの日付で保存日を決めない", () => {
    expect(currentDinnerDate(new Date("2027-01-02T14:59:59Z"))).toBe("2027-01-02");
    expect(currentDinnerDate(new Date("2027-01-02T15:00:00Z"))).toBe("2027-01-03");
  });

  it("存在しない日付や小数・範囲外の人数、世帯の指定を受け付けない", () => {
    for (const value of [
      { date: "2027-02-30", familySize: normal },
      { date: "2027-01-02", familySize: { adultCount: 0, childCount: 2 } },
      { date: "2027-01-02", familySize: { adultCount: 2, childCount: 2.5 } },
      { date: "2027-01-02", familySize: { adultCount: 11, childCount: 0 } },
      { date: "2027-01-02", familySize: normal, householdId: "another-household" },
    ]) expect(dinnerServingInputSchema.safeParse(value).success).toBe(false);
    expect(dinnerServingInputSchema.safeParse({ date: "2027-01-02", familySize: null }).success).toBe(true);
  });

  it("指定した家庭と期間だけの上書きを取得する", async () => {
    const chain = {
      select: vi.fn(() => chain), eq: vi.fn(() => chain), gte: vi.fn(() => chain),
      lte: vi.fn(async () => ({ data: [{ date: "2027-01-02", adult_count: 2, child_count: 2 }], error: null })),
    };
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof getDinnerServingOverrides>[0];
    const overrides = await getDinnerServingOverrides(client, "home", "2027-01-01", "2027-01-07");
    expect(chain.eq).toHaveBeenCalledWith("household_id", "home");
    expect(chain.gte).toHaveBeenCalledWith("date", "2027-01-01");
    expect(chain.lte).toHaveBeenCalledWith("date", "2027-01-07");
    expect(overrides).toEqual({ "2027-01-02": { adultCount: 2, childCount: 2 } });
    expect(resolveDinnerServingState(normal, overrides["2027-01-03"]).override).toBeNull();
  });

  it("取得エラーを上書きなしとして扱わない", async () => {
    const chain = {
      select: () => chain, eq: () => chain, gte: () => chain,
      lte: async () => ({ data: null, error: { message: "offline" } }),
    };
    const client = { from: () => chain } as unknown as Parameters<typeof getDinnerServingOverrides>[0];
    await expect(getDinnerServingOverrides(client, "home", "2027-01-02", "2027-01-02")).rejects.toThrow("dinner_servings_unavailable");
  });
});
