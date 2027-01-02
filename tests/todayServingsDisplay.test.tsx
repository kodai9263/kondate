import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resolveDinnerServingState } from "../shared/dinnerServings";
import { MobileTodayDinner } from "../mobile/src/MobileTodayDinner";
import type { TodaySnapshot } from "../mobile/src/today";
import { TodayBoard } from "@/components/features/today/TodayBoard";
import type { PlanMeal } from "@/types/domain";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/app/actions", () => ({ saveTodayServings: vi.fn(), setTodayTaskChecked: vi.fn() }));
vi.mock("@/app/feedback/actions", () => ({ submitMealFeedback: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowser: () => null }));

const familySize = { adultCount: 2, childCount: 3 };
const dinner: PlanMeal["dinner"] = {
  dow: "土", fish: false, kids: true,
  dinner: "そば", side: "", cookMin: 15, prepMin: 0, servingsBase: 1,
  morning: [], sideSteps: [],
  seasonings: ["そば 1束", "【☆油揚げ用調味料】", "水 100cc", "しょうゆ 大さじ1/2", "【★つゆ】", "水 300cc", "みりん 大さじ2"],
  evening: ["☆を入れて5分煮る。", "別の鍋に★を入れる。"],
};
const today: PlanMeal = { date: "2027-01-02", dow: "土", dayIndex: 0, breakfast: null, dinner };
const snapshot: TodaySnapshot = { version: 1, fetchedAt: "2027-01-02T00:00:00Z", familySize,
  dinnerServingState: resolveDinnerServingState(familySize), today };

describe("今日の人数と調味料の実画面", () => {
  it("スマホの初期表示は設定人数で換算し、人数選択を毎回表示しない", () => {
    const html = renderToStaticMarkup(<MobileTodayDinner snapshot={snapshot} accessToken="test" online onSaved={() => {}} />);
    expect(html).toContain("設定の人数");
    expect(html).toContain("大人2人・子ども3人");
    expect(html).toContain("材料・調味料（4人分）");
    expect(html).toContain("400cc");
    expect(html).toContain("1200cc");
    expect(html).toContain("今日の人数を変更");
    expect(html).not.toContain("<select");
    expect(html).not.toContain("☆");
    expect(html).not.toContain("★");
    expect(html).toContain("5分煮る");
  });

  it("保存した今日だけの人数を使い、翌日の通常人数には持ち越さない", () => {
    const changed = { ...snapshot, dinnerServingState: resolveDinnerServingState(familySize, { adultCount: 2, childCount: 2 }) };
    const current = renderToStaticMarkup(<MobileTodayDinner snapshot={changed} accessToken="test" online onSaved={() => {}} />);
    expect(current).toContain("今日だけの人数");
    expect(current).toContain("320cc");
    expect(current).toContain("960cc");
    const tomorrow = renderToStaticMarkup(<MobileTodayDinner snapshot={{ ...snapshot, today: { ...today, date: "2027-01-03" } }} accessToken="test" online onSaved={() => {}} />);
    expect(tomorrow).toContain("設定の人数");
    expect(tomorrow).toContain("400cc");
  });

  it("元人数が不明な材料を、設定人数へ換算済みとは表示しない", () => {
    const unknown = { ...snapshot, today: { ...today, dinner: { ...dinner, servingsBase: undefined } } };
    const html = renderToStaticMarkup(<MobileTodayDinner snapshot={unknown} accessToken="test" online onSaved={() => {}} />);
    expect(html).toContain("元の分量（人数未確認）");
    expect(html).not.toContain("材料・調味料（4人分）");
    expect(html).toContain("100cc");
  });

  it("Webも同じ設定人数と調味料を表示し、区分見出しを作業数へ含めない", () => {
    const bindings = { breakfast: [], morning: [],
      seasoning: dinner.seasonings.map((text, index) => ({ text, planEntryId: "entry", stepId: `i${index}`, checked: false })),
      evening: dinner.evening.map((text, index) => ({ text, planEntryId: "entry", stepId: `s${index}`, checked: false })),
    };
    const html = renderToStaticMarkup(<TodayBoard familySize={familySize} today={today} initialTaskBindings={bindings} />);
    expect(html).toContain("設定の人数");
    expect(html).toContain("400cc");
    expect(html).toContain("1200cc");
    expect(html).toContain("残り 7");
    expect(html).not.toContain("☆");
    expect(html).not.toContain("★");
  });
});
