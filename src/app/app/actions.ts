"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getFirstWeekAccess } from "@/lib/billing/firstWeek.server";
import { currentDinnerDate, dinnerServingInputSchema, saveDinnerServingOverride } from "@/lib/family/dinnerServings.server";
import { getSupabaseServer } from "@/lib/supabase/server";
import type { DinnerServingState } from "../../../shared/dinnerServings";

const taskStateSchema = z.object({
  planEntryId: z.string().uuid(),
  stepId: z.string().uuid(),
  checked: z.boolean(),
});

export async function setTodayTaskChecked(input: unknown): Promise<{ ok: boolean; checked?: boolean }> {
  const parsed = taskStateSchema.safeParse(input);
  if (!parsed.success) return { ok: false };

  const supabase = await getSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false };

  const { data, error } = await supabase.rpc("set_task_checked", {
    target_plan_entry_id: parsed.data.planEntryId,
    target_step_id: parsed.data.stepId,
    target_checked: parsed.data.checked,
  });

  if (error) return { ok: false };
  return { ok: true, checked: data === true };
}

export async function saveTodayServings(input: unknown): Promise<{ ok: boolean; error?: string; state?: DinnerServingState }> {
  const parsed = dinnerServingInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "人数を確認してください。" };
  if (parsed.data.date !== currentDinnerDate()) return { ok: false, error: "日付が変わりました。今日の献立を読み込み直してください。" };
  try {
    const access = await getFirstWeekAccess();
    if (!access.canPlan) return { ok: false, error: "人数の保存には有効なプランまたは無料体験が必要です。" };
    if (!access.paid && !access.trial) return { ok: false, error: "先に献立の初期設定を完了してください。" };
    const state = await saveDinnerServingOverride(access.supabase, parsed.data);
    revalidatePath("/app");
    revalidatePath("/app/shopping");
    return { ok: true, state };
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message === "dinner_date_changed"
      ? "日付が変わりました。今日の献立を読み込み直してください。"
      : "人数を保存できませんでした。通信状態を確認してお試しください。" };
  }
}
