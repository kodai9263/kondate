import { MenuEditor } from "./MenuEditor";
import { useEffect, useRef, useState } from "react";
import { loadMenu, type MenuItem, type MenuResponse } from "./menu";
import { RecipeIngredients, RecipeStepText } from "../../shared/RecipeIngredients";
import { buildDinnerDisplay } from "../../shared/dinnerDisplay";

export function Menu({ userId, accessToken, online, onSaved, onOpenPlans }: { userId: string | null; accessToken: string; online: boolean; onSaved?: () => void; onOpenPlans?: () => void }) {
  const [editor, setEditor] = useState<{id: string | null} | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const deleteLock = useRef(false);
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<MenuItem | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "custom">("all");
  const [epoch, setEpoch] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: MenuResponse; error?: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const selectedId = selected?.id; const selectedKind = selected?.kind;
  const key = JSON.stringify([accessToken, selectedId, selectedKind, online, epoch]);
  const data = online && result?.key === key ? result.data : undefined;
  const error = result?.key === key ? result.error : undefined;
  const loading = online && result?.key !== key;
  useEffect(() => {
    const abort = new AbortController();
    if (online) void loadMenu(accessToken, selected, abort.signal).then((value) => {
      if (!abort.signal.aborted) setResult({ key, data: value });
    }).catch((cause: unknown) => {
      if (!abort.signal.aborted) setResult({ key, error: cause instanceof Error ? cause.message : "メニューを読み込めませんでした。" });
    });
    return () => abort.abort();
  }, [accessToken, selected, key, online]);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView({ block: "start" }); }, [selected]);
  const normalized = query.normalize("NFKC").trim().toLocaleLowerCase("ja");
  const items = data?.items?.filter((item) => (filter !== "custom" || item.kind === "custom") && item.name.normalize("NFKC").toLocaleLowerCase("ja").includes(normalized)) ?? [];
  const recipe = data?.recipe;
  const display = recipe ? buildDinnerDisplay({ seasonings: recipe.ingredients, evening: [...recipe.morning, ...recipe.steps], servingsBase: recipe.servings }, recipe.servings) : null;
  async function removeRecipe() {
    if (!recipe || recipe.kind !== "custom" || !online || deleteLock.current) return;
    deleteLock.current=true; setDeleting(true); setDeleteError("");
    try {
      const response=await fetch(`${import.meta.env.VITE_API_BASE_URL?.replace(/\/$/,"")??""}/api/mobile/v1/recipes/editor`,{method:"DELETE",headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"application/json"},body:JSON.stringify({id:recipe.id})});
      if (!response.ok) throw new Error(response.status===401 ? "ログインし直してから削除してください。" : "削除結果を確認できませんでした。通信を確認して、もう一度お試しください。");
      setConfirmDelete(false); setSelected(null); setEpoch(value=>value+1); setNotice("メニューを削除しました。保存済みの献立は残っています。"); onSaved?.();
    } catch(cause) { setDeleteError(cause instanceof Error ? cause.message : "削除できませんでした。"); }
    finally { deleteLock.current=false; setDeleting(false); }
  }
  if(editor) return <MenuEditor key={editor.id ?? "new"} id={editor.id} userId={userId} accessToken={accessToken} online={online} onOpenPlans={onOpenPlans} onClose={() => { setEditor(null); setEpoch(value=>value+1); }} onSaved={() => { setEditor(null); setSelected(null); setEpoch(value=>value+1); setNotice("メニューを保存しました。Web版にも反映されます。"); onSaved?.(); }} />;
  return <section className="menu-page">
    {notice && <p className="notice-message" role="status">{notice}</p>}
    {!selected && <button className="secondary-button" type="button" disabled={!online} onClick={()=>setEditor({id:null})}>メニューを登録</button>}
    {selected && <button type="button" className="secondary-button" disabled={deleting} onClick={() => {setConfirmDelete(false);setDeleteError("");setSelected(null);}}>メニュー一覧に戻る</button>}
    <div className="page-heading"><span className="section-tag">メニュー</span><h1 ref={heading} tabIndex={-1}>{selected?.name ?? "料理を探す"}</h1><p>{selected ? "材料をそろえて、作り方を上から順に進められます。" : "Web版のメニューをアプリでも確認できます。"}</p></div>
    {!online && <p className="read-only-note" role="status">メニューを見るには通信が必要です。接続を戻してお試しください。</p>}
    {loading && <p role="status">メニューを読み込んでいます…</p>}
    {error && <p className="error-message" role="alert">{error}</p>}
    <button className="secondary-button" type="button" disabled={!online || loading} onClick={() => setEpoch((value) => value + 1)}>最新のメニューを確認</button>
    {!selected && <><label className="menu-search">料理名で検索<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="例：鮭、カレー" /></label>
      <div className="menu-filters" aria-label="メニューの種類"><button className="secondary-button" type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>すべて</button><button className="secondary-button" type="button" aria-pressed={filter === "custom"} onClick={() => setFilter("custom")}>わが家</button></div>
      {data?.items && <><p className="read-only-note">{items.length}品</p><div className="menu-list">{items.map((item) => <button className="menu-card" type="button" key={`${item.kind}:${item.id}`} onClick={() => setSelected(item)}><span><strong>{item.name}</strong><small>{item.kind === "custom" ? "わが家 · " : ""}{item.customized ? "アレンジ済み · " : ""}材料・作り方を見る</small></span><span aria-hidden="true">›</span></button>)}</div>{!items.length && <p role="status">該当するメニューがありません。検索語や種類を変えてお試しください。</p>}</>}
    </>}
    {recipe && <>{recipe.kind === "custom" && <button className="secondary-button" type="button" disabled={!online||deleting} onClick={()=>setEditor({id:recipe.id})}>このメニューを編集</button>}<p className="read-only-note">{recipe.servings}人分{recipe.customized ? " · アレンジ済み" : ""}</p>
      <section className="menu-detail"><h2>材料</h2>{recipe.ingredients.length ? <RecipeIngredients lines={display?.ingredients ?? recipe.ingredients} /> : <p>材料は登録されていません。</p>}</section>
      {display?.warnings.map(warning => <p className="read-only-note" key={warning}>{warning}</p>)}
      {recipe.morning.length > 0 && <section className="menu-detail"><h2>朝の仕込み</h2><ol>{(display?.evening.slice(0, recipe.morning.length) ?? recipe.morning).map((line, index) => <li key={index}>{line}</li>)}</ol></section>}
      <section className="menu-detail"><h2>作り方</h2>{recipe.steps.length ? <ol>{(display?.evening.slice(recipe.morning.length) ?? recipe.steps).map((line, index) => <li key={index}><RecipeStepText text={line} /></li>)}</ol> : <p>作り方は登録されていません。</p>}</section>
      {recipe.notes.length > 0 && <section className="menu-detail"><h2>メモ</h2>{recipe.notes.map((line, index) => <p key={index}>{line}</p>)}</section>}
      {recipe.kind === "custom" && <>
        <button className="secondary-button" type="button" disabled={!online||deleting} onClick={()=>{setDeleteError("");setConfirmDelete(true);}}>このメニューを削除</button>
        {confirmDelete&&<section className="menu-detail" role="alertdialog" aria-labelledby="delete-menu-title" aria-describedby="delete-menu-description">
          <h2 id="delete-menu-title">「{recipe.name}」を削除しますか？</h2>
          <p id="delete-menu-description">家族のメニュー一覧と新しい献立の候補から非表示になります。保存済みの献立は残ります。</p>
          <button className="secondary-button" type="button" disabled={deleting} onClick={()=>setConfirmDelete(false)}>キャンセル</button>
          <button className="primary-button" type="button" disabled={!online||deleting} onClick={()=>void removeRecipe()}>{deleting?"削除中…":"削除する"}</button>
        </section>}
        {deleteError&&<p className="error-message" role="alert">{deleteError}</p>}
      </>}
      {recipe.sourceUrl && /^https:\/\//i.test(recipe.sourceUrl) && <a className="secondary-button" href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer">元レシピを見る</a>}
    </>}
  </section>;
}
