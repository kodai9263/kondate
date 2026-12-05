"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRecipePermissionOwner } from "@/lib/recipes/sourcePermissions.server";
import { publicationError } from "@/lib/recipes/publications";

export type PublicationState = { ok: boolean; message: string };
const inputSchema = z.object({
  recipeId: z.uuid(), version: z.coerce.number().int().min(0),
  operation: z.enum(["publish", "withdraw"]),
  revision: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  confirmed: z.literal("yes").optional(),
});
export async function changePublication(_previous: PublicationState, formData: FormData): Promise<PublicationState> {
  const { supabase } = await requireRecipePermissionOwner();
  const parsed = inputSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, message: "入力を確認し、もう一度お試しください。" };
  const value = parsed.data;
  if (value.operation === "publish" && (!value.revision || value.confirmed !== "yes")) {
    return { ok: false, message: "公開内容と、自作の料理であることを確認してください。" };
  }
  const { error } = value.operation === "publish"
    ? await supabase.rpc("publish_original_recipe", { target_id: value.recipeId, expected_revision: value.revision, expected_version: value.version, original_confirmed: true })
    : await supabase.rpc("withdraw_original_recipe", { target_id: value.recipeId, expected_version: value.version });
  if (error) return { ok: false, message: publicationError(error.message) };
  revalidatePath("/admin/recipe-publications");
  revalidatePath("/menus", "layout");
  revalidatePath("/app/recipes", "layout");
  return { ok: true, message: value.operation === "publish" ? "選んだメニューを公開しました。家族用の原本は残っています。" : "公開を取り消しました。家族用の原本は残っています。" };
}
