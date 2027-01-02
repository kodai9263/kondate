import { FreeTrialNotice } from "@/components/features/billing/FreeTrialNotice";
import { getFirstWeekAccess } from "@/lib/billing/firstWeek.server";
import { getBreakfastVersions } from "@/lib/breakfast/server";
import { breakfastForDate } from "@/lib/breakfast/settings";
import { Settings } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";
import { ShoppingSummaryLink } from "@/components/features/shopping/ShoppingSummaryLink";
import { TodayBoard } from "@/components/features/today/TodayBoard";
import { formatShoppingDay, getAdultEquivalent } from "@/lib/family/servings";
import { getDinnerServingOverrides } from "@/lib/family/dinnerServings.server";
import { resolveDinnerServingState } from "../../../shared/dinnerServings";
import { menuData } from "@/lib/menuData";
import { plannedSideName, resolveMonthlyDinnerPlan } from "@/lib/nutrition/planner";
import { resolveCustomSideSteps, resolveDinnerIngredients, resolveDinnerSteps } from "@/lib/nutrition/sideDish";
import { getHouseholdPlannerContext } from "@/lib/nutrition/server";
import { findTodayPlan } from "@/lib/services/planService";
import { getPlannedShopping } from "@/lib/shopping/server";
import { formatShoppingPeriod } from "@/lib/shopping/period";
import { getTodayPlanState } from "@/lib/today/server";

export default async function AppHomePage({ searchParams }: { searchParams: Promise<{ mealFeedback?: string; notice?: string }> }) {
  const params = await searchParams;
  const baseToday = findTodayPlan(menuData);
  const access = await getFirstWeekAccess();
  if (!access.canPlan || (!access.paid && !access.trial)) {
    return <main className="mx-auto max-w-xl px-4 pb-28 pt-6"><h1 className="font-mincho text-2xl font-bold">きょうのごはん</h1><p className="mt-4 leading-7">{access.canPlan ? "人数とアレルギーを確認して、献立と買い物リストを無料で試しましょう。" : "無料体験が終了しました。保存済みの献立は残り、閲覧できます。継続利用には個人・家族プランをご利用ください。"}</p><div className="mt-5 grid gap-3"><Link href={access.canPlan ? "/app/planner/setup" : "/pricing?required=trial_expired"} className={buttonClass({})}>{access.canPlan ? "無料体験で献立を作る" : "継続利用のプランを見る"}</Link><Link href="/menus" className={buttonClass({ variant: "secondary" })}>無料でメニューを見る</Link><Link href="/app/favorites" className={buttonClass({ variant: "secondary" })}>お気に入りを見る</Link><Link href="/app/planner?history=1" className="inline-flex min-h-11 items-center underline">保存済みの献立を見る</Link></div>{access.freeTrial ? <FreeTrialNotice expiresAt={access.freeTrial.expires_at} expired={!access.trialActive} /> : null}</main>;
  }
  const [year, month] = baseToday.date.split("-").map(Number);
  const [plannerContext, breakfastState, servingOverrides] = await Promise.all([
    getHouseholdPlannerContext(year, month), getBreakfastVersions(),
    getDinnerServingOverrides(access.supabase, access.householdId, baseToday.date, baseToday.date),
  ]);
  const breakfast = breakfastForDate(breakfastState.versions, baseToday.date);
  const fallbackToday = { ...baseToday, breakfast: breakfast ? { ...breakfast, minutes: breakfast.minutes ?? undefined } : null };
  const monthlyPlan = resolveMonthlyDinnerPlan(year, month, plannerContext);
  const plannedDinner = monthlyPlan.find((day) => day.date === fallbackToday.date);
  const dinnerSkipped = Boolean(plannedDinner?.skipped);
  const cookingDinner = dinnerSkipped ? undefined : plannedDinner;
  const selectedRecipe = cookingDinner?.recipe;
  const selectedIngredientsText = cookingDinner ? resolveDinnerIngredients(cookingDinner) : undefined;
  const selectedToday = { ...fallbackToday, dinner: {
    ...fallbackToday.dinner,
    dinner: dinnerSkipped ? "今日は作らない日" : selectedRecipe?.name ?? "夕食の候補がありません",
    side: cookingDinner ? plannedSideName(cookingDinner) : "",
    prepMin: 0,
    cookMin: selectedRecipe?.cookMinutes ?? 0,
    totalMin: selectedRecipe?.timeUnconfirmed ? undefined : selectedRecipe?.totalMinutes,
    recipeNotes: selectedRecipe?.recipeNotes,
    servingsBase: selectedRecipe?.servingsBase,
    ingredientsScalable: Boolean(selectedRecipe?.servingsBase),
    morning: [],
    evening: cookingDinner ? resolveDinnerSteps(cookingDinner) ?? [] : [],
    seasonings: selectedIngredientsText?.split("\n").filter(Boolean) ?? [],
    sideSteps: resolveCustomSideSteps(cookingDinner?.sideDish),
    sideServingsBase: cookingDinner?.sideDish?.servingsBase,
    hasSeparateSide: cookingDinner?.sideMode === "custom",
  } };
  const preferences = plannerContext.preferences;
  const planState = await getTodayPlanState(selectedToday, cookingDinner ? {
    recipeId: cookingDinner.recipe.id,
    servings: Math.max(1, Math.ceil(getAdultEquivalent(preferences))),
  } : undefined);
  const { today, taskBindings } = planState;
  const familySize = { adultCount: preferences.adultCount, childCount: preferences.childCount };
  const dinnerServingState = resolveDinnerServingState(familySize, servingOverrides[baseToday.date]);
  const shoppingDayLabel = formatShoppingDay(preferences.shoppingDay);
  const shopping = await getPlannedShopping().catch(() => null);
  const shoppingItemCount = shopping?.groups.reduce((total, group) => total + group.items.length, 0) ?? 0;
  const shoppingPeriodLabel = shopping ? formatShoppingPeriod(shopping.period.start, shopping.period.end) : "読み込みできませんでした";
  return (
    <main className="mx-auto min-h-dvh w-full max-w-[560px] px-4 pb-24 pt-5">
      <header className="mb-6 flex items-center justify-between gap-3">
        <p className="text-sm text-kondate-muted">きょうのごはん</p>
        <div className="flex items-center gap-1">
          <Link href="/pricing" className="inline-flex min-h-11 items-center px-2 text-sm text-kondate-accent">家族プラン</Link>
          <Link href="/account" aria-label="アカウント設定" title="アカウント設定" className={buttonClass({ variant: "secondary", size: "icon" })}><Settings size={19} /></Link>
        </div>
      </header>
      {!access.paid && access.freeTrial ? <FreeTrialNotice expiresAt={access.freeTrial.expires_at} /> : null}
      {params.notice === "family-joined" ? <p role="status" className="mb-5 rounded border border-kondate-done/30 bg-kondate-doneSoft p-3 text-sm text-kondate-ink">家族グループに参加しました。</p> : null}
      {breakfastState.error || planState.loadError ? <p role="alert" className="mb-4 text-sm text-kondate-alert">献立やチェック状態を読み込めませんでした。再読み込みしてお試しください。</p> : null}
      <div className="space-y-8"><TodayBoard familySize={familySize} initialDinnerServingState={dinnerServingState} feedbackStatus={params.mealFeedback} today={today} initialTaskBindings={taskBindings} dinnerAvailable={Boolean(cookingDinner)} dinnerSkipped={dinnerSkipped} /><ShoppingSummaryLink shoppingDayLabel={shoppingDayLabel} itemCount={shoppingItemCount} periodLabel={shoppingPeriodLabel} loadError={!shopping} /></div>
    </main>
  );
}
