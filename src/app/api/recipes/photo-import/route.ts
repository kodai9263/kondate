import { getHouseholdAccess } from "@/lib/billing/access";
import { sameOriginRequest } from "@/lib/auth/requestOrigin";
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

    return { userId: user.id, supabase };
  } catch (error) {
    if (error instanceof PhotoImportError) throw error;
    throw new PhotoImportError("photo_import_unavailable", 503);
  }
}

export function OPTIONS(request: Request) {
  return new Response(null, { status: sameOriginRequest(request) ? 204 : 403,
    headers: { ...noStore, Allow: "GET, POST, OPTIONS" } });
}

export async function GET() {
  try {
    const { supabase } = await authorizePhotoImport();
    const access = await getHouseholdAccess(supabase);
    return Response.json({ version: 1, canImport: access.canImportPhotos }, { headers: noStore });
  } catch (error) { return recipePhotoFailure(error, noStore); }
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  try {
    const { userId } = await authorizePhotoImport();
    return Response.json(await createRecipePhotoDraft(request, userId), { headers: noStore });
  } catch (error) {
    return recipePhotoFailure(error, noStore);
  }
}
