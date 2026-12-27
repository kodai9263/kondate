"use server";

import { recipeSharingFromForm } from "../../../../../shared/recipeSharing";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSupabaseServer } from "@/lib/supabase/server";
import { recipeEditorFields, recipeImportFields, recipeSharingSchema } from "@/lib/recipes/editorSchema";
import { fetchPrivateRecipe, privateImportMessage, privateRecipeUrl } from "@/lib/recipes/privateImport";

export async function importRecipeFromUrl(input: unknown) {
  const url = z.string().trim().max(2048).safeParse(input);
  if (!url.success) return { ok: false as const, message: "レシピのURLを入力してください。" };
  try {
    privateRecipeUrl(url.data);
    const supabase = await getSupabaseServer();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false as const, message: "ログインしてから取り込んでください。" };
    const access = await supabase.rpc("reserve_household_recipe_import");
    if (access.error || access.data !== true) return { ok: false as const, message: "取り込めませんでした。家族の利用状況を確認し、10秒ほど待ってから再試行してください。" };
    return { ok: true as const, recipe: await fetchPrivateRecipe(url.data) };
  } catch (error) { return { ok: false as const, message: privateImportMessage(error) }; }
}

// 画面遷移せずに失敗を返し、入力と同じ保存IDを残して再試行できるようにする。
export async function saveRecipe(formData: FormData) {
  const sharing=formData.has("visibility") ? recipeSharingSchema.safeParse(recipeSharingFromForm(formData)) : null;
  if(sharing && !sharing.success) return {ok:false as const,code:"publish",message:"公開先と公開内容の確認を見直してください。"};
  const sourceUrl = formData.get("sourceUrl");
  const source = sourceUrl ? recipeImportFields.safeParse({ sourceUrl, sourceServingsText: formData.get("sourceServingsText"), importConfirmed: formData.get("importConfirmed") }) : null;
  if (source && !source.success) return { ok: false as const, code: "import_paused", message: "対応URL、元の人数、取り込み内容の確認を見直してください。" };
  const parsed = recipeEditorFields.safeParse({
    name: formData.get("name"), side: formData.get("side") ?? "",
    cookMinutes: Number(formData.get("cookMinutes")), servings: Number(formData.get("servings")),
    proteinSource: formData.get("proteinSource"), ingredients: formData.get("ingredients"),
    morning: "", steps: formData.get("steps"), ...(source?.success ? source.data : {}),
    ...(formData.has("importMethod") ? { importMethod: formData.get("importMethod") } : {}),
  });
  if (!parsed.success) return { ok: false as const, code: "invalid", message: "料理名・人数・時間・材料・作り方を確認してください。" };
  const ids = z.object({ id: z.string().uuid(), requestId: z.string().uuid() }).safeParse({ id: formData.get("id") ?? randomUUID(), requestId: formData.get("requestId") ?? randomUUID() });
  if (!ids.success) return { ok: false as const, code: "invalid", message: "保存IDを確認できません。入力内容を控えて画面を開き直してください。" };
  try {
    const supabase = await getSupabaseServer();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false as const, code: "login", message: "ログインし直してください。入力内容はコピーして控えてください。" };
    const args={target_id:ids.data.id,request_id:ids.data.requestId,expected_revision:null,fields:parsed.data};
    const {error}=sharing?.success && sharing.data.rightsConfirmed !== undefined
      ? await supabase.rpc("save_household_recipe_with_rights",{...args,visibility:sharing.data.visibility,expected_publication_version:sharing.data.version,rights_confirmed:sharing.data.rightsConfirmed})
      : sharing?.success
      ? await supabase.rpc("save_household_recipe_with_sharing",{...args,visibility:sharing.data.visibility,expected_publication_version:sharing.data.version,original_confirmed:sharing.data.confirmed})
      : await supabase.rpc("save_household_recipe_editor",args);
    if(error?.message.includes("publication_")) return {ok:false as const,code:"publish",message:"公開できませんでした。一般公開する権利の確認と、レシピの公開状態を確認してください。確認待ちのレシピは公開できません。"};
    if (error) return { ok: false as const, code: "save", message: "保存を確認できませんでした。同じ内容でもう一度保存を押してください。" };
    for (const path of ["/app/recipes", "/app/planner", "/app/shopping", "/menus"]) revalidatePath(path, "layout");
    return { ok: true as const, id: ids.data.id };
  } catch { return { ok: false as const, code: "save", message: "保存を確認できませんでした。同じ内容でもう一度保存を押してください。" }; }
}

// 旧画面の送信にも同じ検証を適用する。
export async function createRecipe(formData: FormData) {
  const result = await saveRecipe(formData);
  if (!result.ok) redirect(result.code === "login" ? "/login" : `/app/recipes/new?error=${result.code}`);
  redirect("/app/recipes?created=household");
}
