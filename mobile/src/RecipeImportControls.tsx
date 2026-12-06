import { useLayoutEffect, useRef, useState } from "react";
import type { PrivateImportedRecipe } from "../../src/lib/recipes/privateImport";

export async function readPrivateRecipe(url: string, accessToken: string, signal: AbortSignal): Promise<PrivateImportedRecipe> {
  signal.throwIfAborted();
  const base = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";
  const response = await fetch(`${base}/api/mobile/v1/recipes/import`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ url }), signal });
  const value = await response.json();
  // 応答待ちの間に通信・認証が変わった場合、古い読み取り結果を適用しない。
  signal.throwIfAborted();
  if (!response.ok) throw new Error(response.status === 429 ? "10秒ほど待ってから再試行してください。" : response.status === 401 ? "ログインし直してください。" : value.message ?? "取り込めませんでした。通信と家族の利用状況を確認してください。");
  if (value.version !== 1 || !value.recipe || typeof value.recipe.steps !== "string") throw new Error("取り込み内容を確認できませんでした。");
  return value.recipe;
}

export function RecipeImportControls({ accessToken, disabled, onImport, onBusy }: { accessToken: string; disabled: boolean; onImport: (recipe: PrivateImportedRecipe) => void; onBusy: (busy: boolean) => void }) {
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");
  const [reading, setReading] = useState(false);
  const active = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useLayoutEffect(() => () => { generation.current += 1; active.current?.abort(); active.current = null; setReading(false); onBusy(false); }, [accessToken, onBusy]);
  useLayoutEffect(() => { if (disabled) active.current?.abort(); }, [disabled]);
  async function read(event: React.FormEvent) {
    event.preventDefault(); if (active.current || disabled) return;
    const controller = new AbortController(); active.current = controller;
    const current = ++generation.current;
    const finish = () => { if (generation.current === current) { active.current = null; setReading(false); onBusy(false); } };
    controller.signal.addEventListener("abort", finish, { once: true });
    setReading(true); onBusy(true); setMessage("");
    try {
      const recipe = await readPrivateRecipe(url, accessToken, AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]));
      if (controller.signal.aborted || current !== generation.current) return;
      onImport(recipe); setMessage("読み取りました。元のページと材料・作り方を確認してください。栄養値は自動登録しません。");
    } catch (cause) {
      if (!controller.signal.aborted && current === generation.current) setMessage(cause instanceof Error ? cause.message : "取り込めませんでした。入力済みの内容は残っています。");
    } finally { controller.signal.removeEventListener("abort", finish); finish(); }
  }
  return <form className="menu-editor" onSubmit={event => void read(event)}>
    <label>レシピのURL<input type="url" required maxLength={2048} value={url} onChange={event => setUrl(event.target.value)} disabled={disabled || reading} /></label>
    <p>キッコーマンの対応ページから材料・作り方を読み取ります。その他のサイトは下の欄へ入力・貼り付けできます。</p>
    <button className="secondary-button" disabled={disabled || reading}>材料・作り方を読み取る</button>
    {message && <p role="status">{message}</p>}
  </form>;
}
