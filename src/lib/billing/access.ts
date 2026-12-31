import { z } from "zod";
import type { getSupabaseServer } from "@/lib/supabase/server";

const householdAccessSchema = z.object({
  planId: z.enum(["free", "individual_monthly", "individual_yearly", "family_monthly", "family_yearly"]),
  hasPaidPlan: z.boolean(),
  canPlan: z.boolean(),
  canShare: z.boolean(),
  canAccess: z.boolean(),
  canPurchase: z.boolean(),
  canImportPhotos: z.boolean().default(false),
  trialActive: z.boolean(),
  trialExpiresAt: z.string().datetime({ offset: true }).nullable(),
  billingUserId: z.string().uuid().nullable(),
});

export type HouseholdAccess = z.infer<typeof householdAccessSchema>;
type Client = Awaited<ReturnType<typeof getSupabaseServer>>;

export async function getHouseholdAccess(client: Client): Promise<HouseholdAccess> {
  // 利用者ごとの権限は、RLSと同じDB判定で確認する。取得失敗時に権限を補完しない。
  const { data, error } = await client.rpc("get_household_access");
  const parsed = householdAccessSchema.safeParse(data);
  if (error || !parsed.success) throw new Error("household_access_unavailable");
  return parsed.data;
}
