import { planningAccessMessage, PlanningSetupRequired } from "./planningAccess";
import type { FamilySize } from "../../src/lib/family/servings";
import { isDinnerFamilySize, resolveDinnerServingState, type DinnerServingState } from "../../shared/dinnerServings";

export type TodaySnapshot = {
  version: 1;
  fetchedAt: string;
  familySize?: FamilySize;
  servings?: number;
  dinnerServingState?: DinnerServingState;
  today: {
    date: string;
    dow: string;
    breakfast: { name: string; minutes?: number; tasks: string[] } | null;
    dinner: {
      dinner: string;
      side: string;
      cookMin: number;
      totalMin?: number;
      morning: string[];
      evening: string[];
      seasonings: string[];
      sideSteps?: string[];
      servingsBase?: number;
      sideServingsBase?: number;
      hasSeparateSide?: boolean;
    };
  };
};

export async function loadToday(accessToken: string): Promise<TodaySnapshot> {
  const apiBase = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";
  const response = await fetch(`${apiBase}/api/mobile/v1/today`, {
    headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store",
  });
  if (response.status === 401) throw new Error("ログインの有効期限が切れました。もう一度ログインしてください。");
  if (response.status === 403) {
    const body: unknown = await response.json().catch(() => null);
    const code = body && typeof body === "object" && "error" in body ? body.error : null;
    if (code === "planner_setup_required") throw new PlanningSetupRequired();
    throw new Error(planningAccessMessage(code) ?? "献立を表示できませんでした。「設定」で利用状態を確認してください。");
  }
  if (!response.ok) throw new Error("今日の献立を読み込めませんでした。接続を確認してください。");
  const value: unknown = await response.json();
  if (!isTodaySnapshot(value)) throw new Error("今日の献立の形式を確認できませんでした。");
  return value;
}

function isTodaySnapshot(value: unknown): value is TodaySnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<TodaySnapshot>;
  return snapshot.version === 1 && typeof snapshot.fetchedAt === "string"
    && typeof snapshot.today?.date === "string" && typeof snapshot.today?.dow === "string"
    && typeof snapshot.today?.dinner?.dinner === "string"
    && (snapshot.familySize === undefined || isDinnerFamilySize(snapshot.familySize))
    && (snapshot.dinnerServingState === undefined || isDinnerServingState(snapshot.dinnerServingState))
    && Array.isArray(snapshot.today.dinner.evening)
    && Array.isArray(snapshot.today.dinner.seasonings);
}

function isDinnerServingState(value: unknown): value is DinnerServingState {
  if (!value || typeof value !== "object") return false;
  const state = value as DinnerServingState;
  if (!isDinnerFamilySize(state.defaultFamilySize) || !isDinnerFamilySize(state.familySize)
    || (state.override !== null && !isDinnerFamilySize(state.override))) return false;
  const expected = resolveDinnerServingState(state.defaultFamilySize, state.override);
  return state.servings === expected.servings && state.familySize.adultCount === expected.familySize.adultCount
    && state.familySize.childCount === expected.familySize.childCount;
}

export async function saveTodayDinnerServings(accessToken: string, date: string, familySize: FamilySize | null): Promise<DinnerServingState> {
  const apiBase = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";
  const response = await fetch(`${apiBase}/api/mobile/v1/today/servings`, {
    method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ date, familySize }), cache: "no-store",
  });
  if (response.status === 401) throw new Error("ログインの有効期限が切れました。もう一度ログインしてください。");
  if (response.status === 409) throw new Error("日付が変わりました。今日の献立を読み込み直してください。");
  if (!response.ok) throw new Error("人数を保存できませんでした。接続と利用状態を確認してもう一度お試しください。");
  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || !("state" in value) || !isDinnerServingState(value.state)) {
    throw new Error("人数の保存結果を確認できませんでした。今日の献立を読み込み直してください。");
  }
  return value.state;
}
