import { afterEach, describe, expect, it, vi } from "vitest";
import { loadToday, saveTodayDinnerServings } from "../mobile/src/today";
import { resolveDinnerServingState } from "../shared/dinnerServings";

afterEach(() => vi.unstubAllGlobals());

describe("スマホの日別人数保存", () => {
  it("対象日と今日だけの人数を送り、確認できた保存結果を返す", async () => {
    const state = resolveDinnerServingState({ adultCount: 2, childCount: 3 }, { adultCount: 2, childCount: 0 });
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ state }));
    vi.stubGlobal("fetch", fetch);
    await expect(saveTodayDinnerServings("test-token", "2027-01-02", state.override)).resolves.toEqual(state);
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({ date: "2027-01-02", familySize: state.override });
  });

  it("日付変更時は保存済みとして扱わず、再読込を案内する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "today_changed" }, { status: 409 })));
    await expect(saveTodayDinnerServings("test-token", "2027-01-02", null)).rejects.toThrow("日付が変わりました");
  });

  it("保存応答の人数と分量が不一致なら採用しない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ state: { ...resolveDinnerServingState({ adultCount: 2, childCount: 0 }), servings: 99 } })));
    await expect(saveTodayDinnerServings("test-token", "2027-01-02", null)).rejects.toThrow("保存結果を確認できません");
  });

  it("古いAPIのfamilySizeでも設定人数を受け取れる", async () => {
    const data = { version: 1, fetchedAt: "2027-01-02T00:00:00Z", familySize: { adultCount: 2, childCount: 3 }, servings: 4,
      today: { date: "2027-01-02", dow: "土", breakfast: null, dinner: { dinner: "そば", evening: [], seasonings: [] } } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(data)));
    await expect(loadToday("test-token")).resolves.toEqual(data);
  });
});
