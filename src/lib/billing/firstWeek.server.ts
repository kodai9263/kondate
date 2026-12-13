import { getMobileContext } from "@/lib/mobile/context";
import { cache } from "react";
import type { FreeTrial } from "./freeTrial";
import { getHouseholdAccess } from "./access";
import { getSupabaseServer } from "@/lib/supabase/server";

export const getFirstWeekAccess = cache(async (client?: Awaited<ReturnType<typeof getSupabaseServer>>, accessToken?: string) => {
  const supabase = client ?? await getSupabaseServer();
  const trusted = getMobileContext(supabase);
  const { data: { user }, error: authError } = trusted ? { data: { user: trusted.user }, error: null } : await supabase.auth.getUser(accessToken);
  if (authError || !user) throw new Error("first_week_auth_required");
  const { data: profile, error: profileError } = trusted ? { data: { household_id: trusted.householdId }, error: null } : await supabase.from("profiles").select("household_id").eq("id", user.id).single();
  if (profileError || !profile?.household_id) throw new Error("first_week_household_unavailable");
  const [access, { data: trial, error: trialError }, { data: freeTrial, error: freeTrialError }] = await Promise.all([
    trusted?.access ?? getHouseholdAccess(supabase),
    supabase.from("household_first_weeks").select("selected_start,start_date,allergies_confirmed_at").eq("household_id", profile.household_id).maybeSingle(),
    supabase.from("household_free_trials").select("started_at,expires_at").eq("household_id", profile.household_id).maybeSingle(),
  ]);
  if (trialError || freeTrialError) throw new Error("first_week_access_unavailable");
  if (!access.canAccess) throw new Error("family_access_required");
  if (user.is_anonymous && !access.canPlan) throw new Error("first_week_auth_required");
  return { supabase, user, householdId: profile.household_id as string,
    paid: access.hasPaidPlan,
    canShare: access.canShare,
    planId: access.planId,
    freeTrial: freeTrial as FreeTrial | null,
    trialActive: access.trialActive,
    canPlan: access.canPlan,
    trial: trial as { selected_start: string; start_date: string | null; allergies_confirmed_at: string } | null };
});
