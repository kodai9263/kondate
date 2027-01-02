import { getFirstWeekAccess } from "@/lib/billing/firstWeek.server";
import { currentDinnerDate, dinnerServingInputSchema, saveDinnerServingOverride } from "@/lib/family/dinnerServings.server";
import { authorizeMobileRequest, mobileJsonError, mobileNoStore, mobileOrigin, mobileResponseHeaders } from "@/lib/mobile/request";

export function OPTIONS(request: Request) {
  const origin = mobileOrigin(request);
  if (origin === false || origin === null) return new Response(null, { status: 403, headers: mobileNoStore });
  return new Response(null, { status: 204, headers: {
    ...mobileResponseHeaders(origin), "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "600",
  } });
}

export async function POST(request: Request) {
  const origin = mobileOrigin(request);
  if (origin === false) return mobileJsonError("origin_not_allowed", 403, null);
  try {
    const authorized = await authorizeMobileRequest(request, origin);
    if (authorized instanceof Response) return authorized;
    const parsed = dinnerServingInputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return mobileJsonError("invalid_dinner_servings", 400, origin);
    if (parsed.data.date !== currentDinnerDate()) return mobileJsonError("dinner_date_changed", 409, origin);
    const access = await getFirstWeekAccess(authorized.supabase, authorized.accessToken);
    if (!access.canPlan) return mobileJsonError("free_trial_expired", 403, origin);
    if (!access.paid && !access.trial) return mobileJsonError("planner_setup_required", 403, origin);
    const state = await saveDinnerServingOverride(authorized.supabase, parsed.data);
    return Response.json({ state }, { headers: mobileResponseHeaders(origin) });
  } catch (error) {
    if (error instanceof Error && error.message === "dinner_date_changed") return mobileJsonError("dinner_date_changed", 409, origin);
    return mobileJsonError("dinner_servings_unavailable", 503, origin);
  }
}
