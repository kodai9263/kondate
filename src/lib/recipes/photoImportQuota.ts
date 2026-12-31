import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { PhotoImportError } from "@/lib/recipes/photoImport";
import { z } from "zod";

export function assertRecipePhotoImportEnabled() {
  const expiration = z.string().datetime({ offset: true }).safeParse(process.env.RECIPE_PHOTO_IMPORT_EXPIRES_AT);
  const expiresAt = expiration.success ? Date.parse(expiration.data) : Number.NaN;
  if (process.env.RECIPE_PHOTO_IMPORT_ENABLED !== "true"
    || !process.env.OPENAI_API_KEY?.trim()
    || !Number.isFinite(expiresAt)
    || expiresAt <= Date.now()) {
    throw new PhotoImportError("photo_import_unavailable", 503);
  }
}

const reservationSchema = z.union([
  z.object({ reservationId: z.uuid(), tier: z.enum(["free", "family"]), limit: z.number().int().positive(), remaining: z.number().int().nonnegative() }),
  z.object({ reservationId: z.uuid(), tier: z.literal("unlimited"), limit: z.null(), remaining: z.null() }),
]);

export async function reserveRecipePhotoImport(userId: string) {
  try {
    const { data, error } = await getSupabaseAdmin().rpc("reserve_recipe_photo_import_quota", { target_user_id: userId });
    if (error) throw new PhotoImportError("photo_import_unavailable", 503);
    const code = data && typeof data === "object" ? data.error : null;
    if (["photo_import_free_limit", "photo_import_monthly_limit", "photo_import_service_limit"].includes(code)) {
      throw new PhotoImportError(code, 429);
    }
    if (code === "family_access_required" || code === "photo_import_paid_required") throw new PhotoImportError(code, 403);
    const result = reservationSchema.safeParse(data);
    if (!result.success) throw new PhotoImportError("photo_import_unavailable", 503);
    return result.data;
  } catch (error) {
    if (error instanceof PhotoImportError) throw error;
    throw new PhotoImportError("photo_import_unavailable", 503);
  }
}

export async function finishRecipePhotoImport(userId: string, reservationId: string, succeeded: boolean) {
  try {
    const { data, error } = await getSupabaseAdmin().rpc("finish_recipe_photo_import_quota", {
      target_user_id: userId, reservation_id: reservationId, succeeded,
    });
    if (error || data !== true) throw new PhotoImportError("photo_import_unavailable", 503);
  } catch {
    throw new PhotoImportError("photo_import_unavailable", 503);
  }
}
