"use client";

import { useActionState } from "react";
import { buttonClass } from "@/components/ui/Button";
import { changePublication } from "./actions";

export function PublicationForm({ recipeId, version, revision, operation }: {
  recipeId: string; version: number; revision?: string; operation: "publish" | "withdraw";
}) {
  const [state, action, pending] = useActionState(changePublication, { ok: false, message: "" });
  return <form action={action} className="mt-4 space-y-3">
    <input type="hidden" name="recipeId" value={recipeId} />
    <input type="hidden" name="version" value={version} />
    <input type="hidden" name="operation" value={operation} />
    {revision && <input type="hidden" name="revision" value={revision} />}
    {operation === "publish" ? <label className="flex items-start gap-3 text-sm leading-7">
      <input className="mt-2 size-5 shrink-0" type="checkbox" name="confirmed" value="yes" required />
      この材料・作り方は自分が作成したもので、外部サイトや他人のレシピの転載ではありません。表示内容を全利用者へ公開します。
    </label> : <p className="text-sm leading-7">一覧・詳細の公開を取り消します。すでに利用者が端末などに保存した内容は回収されません。</p>}
    <button disabled={pending} className={buttonClass({ variant: operation === "withdraw" ? "secondary" : "ink" })}>
      {pending ? "反映中…" : operation === "withdraw" ? "公開を取り消す" : version ? "この内容で公開・更新する" : "このメニューを公開する"}
    </button>
    {state.message && <p role={state.ok ? "status" : "alert"} className="text-sm leading-7">{state.message}</p>}
  </form>;
}
