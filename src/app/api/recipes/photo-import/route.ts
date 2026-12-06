import { sameOriginRequest } from "@/lib/auth/requestOrigin";
import { canAccessHousehold } from "@/lib/billing/entitlements";
import { getSupabaseServer } from "@/lib/supabase/server";
import { PhotoImportError } from "@/lib/recipes/photoImport";
import { createRecipePhotoDraft, recipePhotoFailure } from "@/lib/recipes/photoImportRequest";

export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store", Vary: "Origin" };

async function authorizePhotoImport() {
  try {
    const supabase = await getSupabaseServer();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user || user.is_anonymous) throw new PhotoImportError("unauthenticated", 401);

    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("household_id").eq("id", user.id).single();
    if (profileError) throw new PhotoImportError("photo_import_unavailable", 503);
    if (!profile?.household_id) throw new PhotoImportError("family_access_required", 403);

    const [{ data: subscription, error: subscriptionError }, { data: firstMember, error: firstMemberError }] = await Promise.all([
      supabase.from("household_billing_access").select("status,current_period_end")
        .eq("household_id", profile.household_id).maybeSingle(),
      supabase.from("profiles").select("id").eq("household_id", profile.household_id)
        .order("created_at", { ascending: true }).limit(1).maybeSingle(),
    ]);
    if (subscriptionError || firstMemberError || !firstMember) throw new PhotoImportError("photo_import_unavailable", 503);
    if (!canAccessHousehold({ userId: user.id, firstMemberId: firstMember.id,
      status: subscription?.status, currentPeriodEnd: subscription?.current_period_end })) {
      throw new PhotoImportError("family_access_required", 403);
    }
    return user.id;
  } catch (error) {
    if (error instanceof PhotoImportError) throw error;
    throw new PhotoImportError("photo_import_unavailable", 503);
  }
}

export function OPTIONS(request: Request) {
  return new Response(null, { status: sameOriginRequest(request) ? 204 : 403,
    headers: { ...noStore, Allow: "POST, OPTIONS" } });
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  try {
    const userId = await authorizePhotoImport();
    return Response.json(await createRecipePhotoDraft(request, userId), { headers: noStore });
  } catch (error) {
    return recipePhotoFailure(error, noStore);
  }
}
