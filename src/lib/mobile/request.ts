import { registerMobileContext } from "./context";
import { getHouseholdAccess } from "@/lib/billing/access";
import { createMobileRequestClient } from "@/lib/supabase/mobile";

export const mobileNoStore = { "Cache-Control": "private, no-store", Vary: "Origin" };

export function mobileOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  if (origin === "capacitor://localhost" || origin === "http://localhost") return origin;
  if (process.env.NODE_ENV !== "production" && origin === process.env.MOBILE_DEV_ORIGIN) return origin;
  return false;
}

export function mobileResponseHeaders(origin: string | null) {
  return {
    ...mobileNoStore,
    ...(origin ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Kondate-Billing-Version" } : {}),
  };
}

export function mobileJsonError(error: string, status: number, origin: string | null) {
  return Response.json({ error }, { status, headers: mobileResponseHeaders(origin) });
}

export async function authorizeMobileRequest(request: Request, origin: string | null, options: { requireFamilyAccess?: boolean } = {}) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._~-]{16,4096})$/);
  if (!bearer) return mobileJsonError("unauthenticated", 401, origin);

  const supabase = createMobileRequestClient(bearer[1]);
  const { data: { user }, error: userError } = await supabase.auth.getUser(bearer[1]);
  if (userError || !user) return mobileJsonError("unauthenticated", 401, origin);

  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("household_id").eq("id", user.id).single();
  if (profileError || !profile?.household_id) return mobileJsonError("household_unavailable", 403, origin);

  if (options.requireFamilyAccess === false) {
    registerMobileContext(supabase, { user, householdId: profile.household_id, access: null });
    return { supabase, accessToken: bearer[1], userId: user.id, householdId: profile.household_id };
  }

  let access;
  try { access = await getHouseholdAccess(supabase); }
  catch { return mobileJsonError("household_unavailable", 503, origin); }
  if (!access.canAccess) {
    return mobileJsonError("family_access_required", 403, origin);
  }
  registerMobileContext(supabase, { user, householdId: profile.household_id, access });
  return { supabase, accessToken: bearer[1], userId: user.id, householdId: profile.household_id };
}
