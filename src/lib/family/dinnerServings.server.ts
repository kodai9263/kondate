import { z } from "zod";
import { toDateKey, toTokyoCalendarDate } from "@/lib/dates";
import type { getSupabaseServer } from "@/lib/supabase/server";
import type { FamilySize } from "./servings";
import { isDinnerFamilySize, resolveDinnerServingState } from "../../../shared/dinnerServings";

type DinnerClient = Awaited<ReturnType<typeof getSupabaseServer>>;

export const dinnerServingInputSchema = z.object({
  date: z.string().date(),
  familySize: z.object({
    adultCount: z.number().int().min(1).max(10),
    childCount: z.number().int().min(0).max(10),
  }).strict().nullable(),
}).strict();

export function currentDinnerDate(now = new Date()) {
  return toDateKey(toTokyoCalendarDate(now));
}

export async function getDinnerServingOverrides(client: DinnerClient, householdId: string, start: string, end: string): Promise<Record<string, FamilySize>> {
  const { data, error } = await client.from("household_dinner_servings")
    .select("date,adult_count,child_count").eq("household_id", householdId).gte("date", start).lte("date", end);
  if (error) throw new Error("dinner_servings_unavailable");
  const overrides: Record<string, FamilySize> = {};
  for (const row of data ?? []) {
    const familySize = { adultCount: row.adult_count, childCount: row.child_count };
    if (typeof row.date !== "string" || !isDinnerFamilySize(familySize)) throw new Error("dinner_servings_unavailable");
    overrides[row.date] = familySize;
  }
  return overrides;
}

export async function saveDinnerServingOverride(client: DinnerClient, input: z.infer<typeof dinnerServingInputSchema>) {
  if (input.date !== currentDinnerDate()) throw new Error("dinner_date_changed");
  const { data, error } = await client.rpc("save_today_dinner_servings", {
    target_date: input.date,
    adults: input.familySize?.adultCount ?? null,
    children: input.familySize?.childCount ?? null,
  });
  if (error) {
    if (error.message === "dinner_date_changed") throw new Error("dinner_date_changed");
    throw new Error("dinner_servings_unavailable");
  }
  if (!data || typeof data !== "object" || !isDinnerFamilySize(data.defaultFamilySize)
    || (data.override !== null && !isDinnerFamilySize(data.override))) throw new Error("dinner_servings_unavailable");
  return resolveDinnerServingState(data.defaultFamilySize, data.override);
}
