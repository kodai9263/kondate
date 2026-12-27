"use client";

import { useState } from "react";
import { sharingUnavailableMessage, type RecipeSharingState, type RecipeVisibility } from "./recipeSharing";

export function RecipeSharingFields({ state, blocked = false, disabled = false }: { state?: RecipeSharingState; blocked?: boolean; disabled?: boolean }) {
  const [selected, setSelected] = useState<RecipeVisibility>(state?.visibility ?? "household");
  const canPublish = !blocked && state?.canPublish !== false;
  const visibility = canPublish ? selected : "household";
  return <fieldset className="recipe-sharing space-y-3 rounded border border-kondate-line p-4" disabled={disabled}>
    <legend>公開先</legend>
    <p>{state?.visibility === "community" ? "現在：みんなに公開中" : "現在：わが家だけ"}</p>
    <input type="hidden" name="publicationVersion" value={state?.version ?? 0} />
    <label className="flex min-h-11 items-start gap-3 leading-7"><input className="mt-1 h-5 w-5 shrink-0" type="radio" name="visibility" value="household" checked={visibility === "household"} onChange={() => setSelected("household")} />わが家だけ</label>
    <label className="flex min-h-11 items-start gap-3 leading-7"><input className="mt-1 h-5 w-5 shrink-0" type="radio" name="visibility" value="community" checked={visibility === "community"} disabled={!canPublish} onChange={() => setSelected("community")} />みんなに公開</label>
    {!canPublish && <p role="status">{sharingUnavailableMessage(state?.reason)}</p>}
    {visibility === "community" && <>
      <p>保存すると、料理名・副菜・人数・時間・材料・朝の仕込み・作り方を公開します。アカウント情報・元画像は公開しません。</p>
      <p>写真・URLから取り込んだ場合も、取り込みの確認とは別に、一般公開できることを確認してください。</p>
      <label className="flex min-h-11 items-start gap-3 leading-7"><input className="mt-1 h-5 w-5 shrink-0" type="checkbox" name="publicationConfirmed" value="yes" required />公開する内容を確認しました。自分で作成した、または一般公開する権利・許可があるレシピです</label>
    </>}
    <p>あとから公開を停止できます。他の人が保存済みの献立に使う公開時点の内容は残ります。</p>
  </fieldset>;
}
