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

export async function reserveRecipePhotoImport(userId: string) {
  try {
    const { data, error } = await getSupabaseAdmin().rpc("reserve_recipe_photo_import", { target_user_id: userId });
    if (error || (data !== true && data !== false)) {
      throw new PhotoImportError("photo_import_unavailable", 503);
    }
    if (!data) throw new PhotoImportError("photo_import_limit", 429);
  } catch (error) {
    if (error instanceof PhotoImportError) throw error;
    throw new PhotoImportError("photo_import_unavailable", 503);
  }
}
