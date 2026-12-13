import { getSupabaseServer } from "@/lib/supabase/server";
import { getHouseholdAccess } from "@/lib/billing/access";

export type BillingContext = {
  userId: string;
  email: string;
  emailVerified: boolean;
  householdId: string;
  access: Awaited<ReturnType<typeof getHouseholdAccess>>;
};

export async function getBillingContext(): Promise<BillingContext> {
  const supabase = await getSupabaseServer();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user?.email || user.is_anonymous) {
    throw new Error("unauthenticated");
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("household_id")
    .eq("id", user.id)
    .single();

  if (profileError || !profile?.household_id) {
    throw new Error("profile_not_found");
  }

  return {
    userId: user.id,
    email: user.email,
    emailVerified: Boolean(user.email_confirmed_at),
    householdId: profile.household_id,
    access: await getHouseholdAccess(supabase),
  };
}
