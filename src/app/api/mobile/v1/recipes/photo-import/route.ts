import { getHouseholdAccess } from "@/lib/billing/access";
import { authorizeMobileRequest, mobileJsonError, mobileNoStore, mobileOrigin, mobileResponseHeaders } from "@/lib/mobile/request";
import { createRecipePhotoDraft, recipePhotoFailure } from "@/lib/recipes/photoImportRequest";
import { getMobileContext } from "@/lib/mobile/context";

export const runtime = "nodejs";
export const maxDuration = 60;

export function OPTIONS(request: Request) {
  const origin = mobileOrigin(request);
  return new Response(null, { status: origin ? 204 : 403,
    headers: origin ? { ...mobileResponseHeaders(origin), "Access-Control-Allow-Methods": "GET, POST, OPTIONS" } : mobileNoStore });
}

async function handle(request: Request, accessOnly: boolean) {
  const origin = mobileOrigin(request);
  if (origin === false) return mobileJsonError("origin_not_allowed", 403, null);
  try {
    let auth;
    try {
      auth = await authorizeMobileRequest(request, origin, { requireFamilyAccess: false });
    } catch {
      return mobileJsonError("photo_import_unavailable", 503, origin);
    }
    if (auth instanceof Response) {
      const status = auth.status === 401 ? 401 : auth.status === 403 ? 403 : 503;
      return mobileJsonError(status === 401 ? "unauthenticated" : status === 403 ? "family_access_required" : "photo_import_unavailable", status, origin);
    }
    const verifiedUser = getMobileContext(auth.supabase)?.user;
    if (!verifiedUser || verifiedUser.id !== auth.userId || verifiedUser.is_anonymous) {
      return mobileJsonError("unauthenticated", 401, origin);
    }
    if (accessOnly) {
      const access = await getHouseholdAccess(auth.supabase);
      return Response.json({ version: 1, canImport: access.canImportPhotos }, { headers: mobileResponseHeaders(origin) });
    }
    return Response.json(await createRecipePhotoDraft(request, auth.userId), { headers: mobileResponseHeaders(origin) });
  } catch (error) {
    return recipePhotoFailure(error, mobileResponseHeaders(origin));
  }
}

export async function GET(request: Request) { return handle(request, true); }
export async function POST(request: Request) { return handle(request, false); }
