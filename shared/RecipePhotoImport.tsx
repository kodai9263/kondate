"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { loadRecipePhotoAccess } from "./recipePhotoAccess";
import type { ReactNode, CSSProperties, ChangeEvent } from "react";
import { maxRecipePhotoCount, type RecipePhotoDraft } from "./recipePhoto";
import { requestRecipePhotoConsent } from "./recipePhotoConsent";
import { prepareRecipePhotos, readRecipePhoto, recipePhotoAccept, recipePhotoWarnings, validateRecipePhotoFile } from "./recipePhotoClient";

type Props = {
  endpoint: string;
  userId: string | null;
  accessToken?: string;
  disabled?: boolean;
  plansAction?: ReactNode;
  onBusyChange: (busy: boolean) => void;
  onApply: (draft: RecipePhotoDraft) => boolean;
};
const buttonStyle: CSSProperties = { minHeight: 44, border: "1px solid #d9b4a6", borderRadius: 10, padding: "10px 14px", background: "white", color: "#9a3625", font: "inherit", fontWeight: 600 };
const buttonAppearance = (disabled: boolean): CSSProperties => ({ ...buttonStyle, ...(disabled ? { opacity: 0.5, cursor: "not-allowed", background: "#f2eee8", color: "#756b63" } : { cursor: "pointer" }) });
const noteStyle: CSSProperties = { margin: "8px 0", fontSize: 13, lineHeight: 1.7, color: "#6b5b50" };

export function RecipePhotoImport(props: Props) {
  const { endpoint, userId, accessToken } = props;
  const key = JSON.stringify([endpoint, userId, accessToken]);
  const [result, setResult] = useState<{ key: string; allowed?: boolean; error?: string } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    if (userId) void loadRecipePhotoAccess(endpoint, abort.signal, accessToken).then(allowed => {
      if (!abort.signal.aborted) setResult({ key, allowed });
    }).catch((cause: unknown) => {
      if (!abort.signal.aborted) setResult({ key, error: cause instanceof Error ? cause.message : "利用条件を確認できませんでした。" });
    });
    return () => abort.abort();
  }, [key, endpoint, userId, accessToken, revision]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") setRevision(value => value + 1); };
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  const current = result?.key === key ? result : null;
  if (current?.allowed === true) return <RecipePhotoImportForm {...props} />;
  return <section style={{ border: "1px solid #e5d5c7", borderRadius: 14, padding: 16, marginBottom: 20 }}>
    <h2 style={{ margin: "0 0 8px", fontSize: 17 }}>写真・スクショから取り込む</h2>
    <p style={noteStyle}>写真取り込みは有料の個人・家族プランで利用できます。無料体験には含まれません。</p>
    {!userId ? <p style={noteStyle}>ログインしてからご利用ください。</p> : current?.error ? <p role="alert" style={noteStyle}>{current.error}</p> : current?.allowed === false ? <>
      <p style={noteStyle}>通常は月30回まで、家族プランは家族全体で共有します。体験中でも有料プランへ切り替えられます。購入を確定すると、その時点から料金が発生します。</p>
      {props.plansAction}
    </> : <p role="status" style={noteStyle}>利用条件を確認しています…</p>}
    {userId && current && <button type="button" style={buttonAppearance(!!props.disabled)} disabled={props.disabled} onClick={() => { setResult(null); setRevision(value => value + 1); }}>利用条件を再確認</button>}
  </section>;
}

export function RecipePhotoImportForm({ endpoint, userId, accessToken, disabled = false, onBusyChange, onApply }: Props) {
  const id = useId();
  const [selected, setSelected] = useState<{ file: File; preview: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<RecipePhotoDraft | null>(null);
  const [applied, setApplied] = useState(false);
  const [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);
  const generation = useRef(0);

  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => { urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); };
  }, []);
  useLayoutEffect(() => () => { generation.current += 1; active.current?.abort(); active.current = null; setBusy(false); onBusyChange(false); }, [endpoint, userId, accessToken, onBusyChange]);
  // 接続状態の変更を反映した直後に中止し、古い結果が入力欄へ届くのを防ぐ。
  useLayoutEffect(() => { if (disabled) active.current?.abort(); }, [disabled]);

  function cancel() {
    generation.current += 1;
    active.current?.abort();
    active.current = null;
    setBusy(false);
    onBusyChange(false);
    setNotice("読み取りを中止しました。入力した内容は変更していません。");
  }

  function updateSelection(next: typeof selected) {
    generation.current += 1;
    active.current?.abort();
    active.current = null;
    setBusy(false); onBusyChange(false);
    setError(""); setNotice(""); setDraft(null); setApplied(false);
    const retained = new Set(next.map(item => item.preview));
    for (const url of previews.current) {
      if (!retained.has(url)) { URL.revokeObjectURL(url); previews.current.delete(url); }
    }
    setSelected(next);
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    try {
      if (selected.length + files.length > maxRecipePhotoCount) throw new Error(`写真は合計${maxRecipePhotoCount}枚まで選べます。不要な写真を外してから追加してください。`);
      files.forEach(validateRecipePhotoFile);
      const added = files.map(file => {
        const preview = URL.createObjectURL(file);
        previews.current.add(preview);
        return { file, preview };
      });
      updateSelection([...selected, ...added]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "画像を選び直してください。");
    }
  }

  function movePhoto(index: number, direction: -1 | 1) {
    const next = [...selected];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    updateSelection(next);
  }

  async function read() {
    if (!selected.length || !userId || disabled || active.current) return;
    if (!requestRecipePhotoConsent(userId)) return;
    const abort = new AbortController();
    active.current = abort;
    const current = ++generation.current;
    const finish = () => { if (current === generation.current) { active.current = null; setBusy(false); onBusyChange(false); } };
    abort.signal.addEventListener("abort", finish, { once: true });
    setBusy(true); onBusyChange(true); setError(""); setNotice(""); setDraft(null); setApplied(false);
    try {
      const image = await prepareRecipePhotos(selected.map(item => item.file), abort.signal);
      const result = await readRecipePhoto(endpoint, image, abort.signal, accessToken);
      if (abort.signal.aborted || current !== generation.current) return;
      setDraft(result);
      setApplied(onApply(result));
    } catch (cause) {
      if (abort.signal.aborted || current !== generation.current) return;
      setError(cause instanceof Error ? cause.message : "写真を読み取れませんでした。通信を確認してください。");
    } finally {
      abort.signal.removeEventListener("abort", finish);
      finish();
    }
  }

  const warnings = draft ? recipePhotoWarnings(draft) : [];
  const cannotRead = disabled || busy || !selected.length || !userId;

  return <section aria-labelledby={`${id}-heading`} style={{ border: "1px solid #e5d5c7", borderRadius: 14, padding: 16, background: "#fffdf8", marginBottom: 20 }}>
    <h2 id={`${id}-heading`} style={{ margin: "0 0 8px", fontSize: 17, fontWeight: 700 }}>写真・スクショから取り込む</h2>
    <p id={`${id}-help`} style={noteStyle}>同じレシピの画像を最大{maxRecipePhotoCount}枚まで選べます。材料と作り方が別の写真でも、表示順にまとめて読み取ります。読み取った内容は、保存前に確認・修正できます。</p>
    <p style={noteStyle}>写真取り込みは有料プラン限定です。通常は月30回まで、家族プランは家族全体で共有します（日本時間の毎月1日にリセット）。まとめて読み取った写真は1回分です。読み取り失敗は回数に含みません。</p>
    <label style={{ display: "block", fontSize: 14, fontWeight: 600 }} htmlFor={`${id}-file`}>レシピの写真を選ぶ</label>
    <input id={`${id}-file`} type="file" multiple accept={recipePhotoAccept} disabled={disabled || busy || selected.length >= maxRecipePhotoCount} onChange={choose} aria-describedby={`${id}-help`} style={{ display: "block", maxWidth: "100%", margin: "10px 0", fontSize: 14 }} />
    {selected.length > 0 && <>
      <p style={noteStyle}>{selected.length} / {maxRecipePhotoCount}枚を選択中。材料・作り方の順に並べてください。</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        {selected.map((item, index) => <figure key={item.preview} style={{ margin: "0 0 12px", minWidth: 0 }}>
          {/* 元の画像は端末内の一時URLだけで表示する。 */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.preview} alt={`取り込むレシピの写真${index + 1}`} style={{ display: "block", width: "100%", height: 180, objectFit: "contain", borderRadius: 8, background: "white" }} />
          <figcaption style={{ ...noteStyle, overflowWrap: "anywhere" }}>{index + 1}枚目：{item.file.name}</figcaption>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" aria-label={`写真${index + 1}を前へ`} disabled={disabled || busy || index === 0} style={buttonAppearance(disabled || busy || index === 0)} onClick={() => movePhoto(index, -1)}>前へ</button>
            <button type="button" aria-label={`写真${index + 1}を後へ`} disabled={disabled || busy || index === selected.length - 1} style={buttonAppearance(disabled || busy || index === selected.length - 1)} onClick={() => movePhoto(index, 1)}>後へ</button>
            <button type="button" aria-label={`写真${index + 1}を外す`} disabled={disabled || busy} style={buttonAppearance(disabled || busy)} onClick={() => updateSelection(selected.filter((_, position) => position !== index))}>外す</button>
          </div>
        </figure>)}
      </div>
      <p style={noteStyle}>元の写真と、下の入力欄の分量・人数・作り方を見比べてください。</p>
    </>}
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <button style={buttonAppearance(cannotRead)} type="button" disabled={cannotRead} onClick={() => void read()}>{busy ? "読み取っています…" : "読み取る"}</button>
      {busy ? <button style={buttonAppearance(false)} type="button" onClick={cancel}>読み取りを中止</button> : selected.length > 0 ? <button style={buttonAppearance(disabled)} type="button" disabled={disabled} onClick={() => updateSelection([])}>すべての写真を外す</button> : null}
    </div>
    {busy && <p role="status" style={noteStyle}>読み取りが終わるまでお待ちください。まだ保存されていません。</p>}
    {error && <p role="alert" style={{ ...noteStyle, color: "#a6322c" }}>{error} 入力した内容は変更していません。</p>}
    {notice && <p role="status" style={noteStyle}>{notice}</p>}
    {draft && <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "#fff2dc" }}>
      <p role="status" style={{ ...noteStyle, marginTop: 0 }}>{applied ? "入力欄に反映しました。内容を確認・修正してから保存してください。" : "読み取りました。入力した内容はまだ変更していません。"}</p>
      {!applied && <button style={buttonAppearance(disabled || busy)} type="button" disabled={disabled || busy} onClick={() => setApplied(onApply(draft))}>読み取った内容を入力欄に反映</button>}
      {warnings.length > 0 && <ul style={{ margin: "8px 0 0", paddingLeft: 22, fontSize: 13, lineHeight: 1.8 }}>
        {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
      </ul>}
    </div>}
  </section>;
}
