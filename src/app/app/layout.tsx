import { redirect } from "next/navigation";
import { getSupabaseServer, isSupabaseConfigured } from "@/lib/supabase/server";
import { AppBottomNav } from "@/components/features/navigation/AppBottomNav";
import { getHouseholdAccess } from "@/lib/billing/access";

export const dynamic = "force-dynamic";

export default async function ProtectedAppLayout({ children }: { children: React.ReactNode }) {
  if (!isSupabaseConfigured()) redirect("/login?error=setup");

  const supabase = await getSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  await supabase.rpc("ensure_current_user_household");
  const { data: profile } = await supabase.from("profiles").select("household_id").eq("id", user.id).single();
  if (!profile?.household_id) redirect("/login?error=profile");

  const access = await getHouseholdAccess(supabase);
  if (!access.canAccess) {
    redirect("/pricing?required=family_access");
  }

  return <>{children}<AppBottomNav /></>;
}
