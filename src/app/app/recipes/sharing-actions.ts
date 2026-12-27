"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSupabaseServer } from "@/lib/supabase/server";
import { recipeSharingSchema } from "@/lib/recipes/editorSchema";
import { publicationError } from "@/lib/recipes/publications";
import { recipeSharingFromForm } from "../../../../shared/recipeSharing";

export async function changeRecipeSharing(_previous: { ok: boolean; message: string }, form: FormData) {
  const parsed = z.object({ id: z.uuid(), revision: z.string(), sharing: recipeSharingSchema }).safeParse({
    id: form.get("recipeId"), revision: form.get("revision") ?? "", sharing: recipeSharingFromForm(form),
  });
  if (!parsed.success) return { ok: false, message: "公開先と公開内容の確認を見直してください。" };
  const supabase = await getSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "ログインし直してください。" };
  const { id, revision, sharing } = parsed.data;
  const { error } = sharing.visibility === "community"
    ? await supabase.rpc("publish_recipe_with_rights", { target_id: id, expected_revision: revision, expected_version: sharing.version, rights_confirmed: sharing.rightsConfirmed === true })
    : await supabase.rpc("withdraw_original_recipe", { target_id: id, expected_version: sharing.version });
  if (error) return { ok: false, message: publicationError(error.message) };
  for (const path of ["/app/recipes", "/app/planner", "/menus"]) revalidatePath(path, "layout");
  return { ok: true, message: sharing.visibility === "community" ? "みんなに公開しました。" : "わが家だけに変更しました。" };
}
