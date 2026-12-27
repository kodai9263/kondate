"use client";

import { useActionState } from "react";
import { RecipeSharingFields } from "../../../../shared/RecipeSharingFields";
import type { RecipeSharingState } from "../../../../shared/recipeSharing";
import { changeRecipeSharing } from "@/app/app/recipes/sharing-actions";
import { PendingButton } from "@/components/ui/PendingButton";

export function RecipeSharingForm({ recipeId, sharing }: { recipeId: string; sharing: RecipeSharingState }) {
  const [result, action, pending] = useActionState(changeRecipeSharing, { ok: false, message: "" });
  return <form action={action} className="mt-8 rounded border border-kondate-line bg-white p-4">
    <input type="hidden" name="recipeId" value={recipeId} />
    <input type="hidden" name="revision" value={sharing.revision ?? ""} />
    <RecipeSharingFields key={`${sharing.version}:${sharing.revision}`} state={sharing} disabled={pending} />
    <p className="my-3 text-sm">この画面に表示された保存済みの内容を公開します。作り方を編集した場合は、先に工程を保存してください。</p>
    {result.message && <p role={result.ok ? "status" : "alert"} className="my-3">{result.message}</p>}
    <PendingButton>公開先を保存</PendingButton>
  </form>;
}
