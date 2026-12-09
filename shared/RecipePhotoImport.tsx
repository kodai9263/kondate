"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ChangeEvent } from "react";
import type { RecipePhotoDraft } from "./recipePhoto";
import { requestRecipePhotoConsent } from "./recipePhotoConsent";
import { prepareRecipePhoto, readRecipePhoto, recipePhotoAccept, recipePhotoWarnings, validateRecipePhotoFile } from "./recipePhotoClient";

type Props = {
  endpoint: string;
  userId: string | null;
  accessToken?: string;
  disabled?: boolean;
  onBusyChange: (busy: boolean) => void;
  onApply: (draft: RecipePhotoDraft) => boolean;
};
const buttonStyle: CSSProperties = { minHeight: 44, border: "1px solid #d9b4a6", borderRadius: 10, padding: "10px 14px", background: "white", color: "#9a3625", font: "inherit", fontWeight: 600 };
const buttonAppearance = (disabled: boolean): CSSProperties => ({ ...buttonStyle, ...(disabled ? { opacity: 0.5, cursor: "not-allowed", background: "#f2eee8", color: "#756b63" } : { cursor: "pointer" }) });
const noteStyle: CSSProperties = { margin: "8px 0", fontSize: 13, lineHeight: 1.7, color: "#6b5b50" };

export function RecipePhotoImport({ endpoint, userId, accessToken, disabled = false, onBusyChange, onApply }: Props) {
  const id = useId();
  const [selected, setSelected] = useState<{ file: File; preview: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<RecipePhotoDraft | null>(null);
  const [applied, setApplied] = useState(false);
  const [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => () => { if (selected) URL.revokeObjectURL(selected.preview); }, [selected]);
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

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    generation.current += 1;
    active.current?.abort();
    active.current = null;
    setBusy(false); onBusyChange(false);
    setError(""); setNotice(""); setDraft(null); setApplied(false);
    try {
      validateRecipePhotoFile(file);
      setSelected({ file, preview: URL.createObjectURL(file) });
    } catch (cause) {
      setSelected(null);
      event.target.value = "";
      setError(cause instanceof Error ? cause.message : "画像を選び直してください。");
    }
  }

  async function read() {
    if (!selected || !userId || disabled || active.current) return;
    if (!requestRecipePhotoConsent(userId)) return;
    const abort = new AbortController();
    active.current = abort;
    const current = ++generation.current;
    const finish = () => { if (current === generation.current) { active.current = null; setBusy(false); onBusyChange(false); } };
    abort.signal.addEventListener("abort", finish, { once: true });
    setBusy(true); onBusyChange(true); setError(""); setNotice(""); setDraft(null); setApplied(false);
    try {
      const image = await prepareRecipePhoto(selected.file, abort.signal);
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
  const cannotRead = disabled || busy || !selected || !userId;

  return <section aria-labelledby={`${id}-heading`} style={{ border: "1px solid #e5d5c7", borderRadius: 14, padding: 16, background: "#fffdf8", marginBottom: 20 }}>
    <h2 id={`${id}-heading`} style={{ margin: "0 0 8px", fontSize: 17, fontWeight: 700 }}>写真・スクショから取り込む</h2>
    <p id={`${id}-help`} style={noteStyle}>材料・作り方が写った画像を1枚選べます。読み取った内容は、保存前に確認・修正できます。</p>
    <p style={noteStyle}>無料は1アカウントにつき初回3回まで。家族プランは家族全体で月30回まで（日本時間の毎月1日にリセット）。読み取り失敗は回数に含みません。</p>
    <label style={{ display: "block", fontSize: 14, fontWeight: 600 }} htmlFor={`${id}-file`}>レシピの写真を選ぶ</label>
    <input ref={input} id={`${id}-file`} type="file" accept={recipePhotoAccept} disabled={disabled || busy} onChange={choose} aria-describedby={`${id}-help`} style={{ display: "block", maxWidth: "100%", margin: "10px 0", fontSize: 14 }} />
    {selected && <figure style={{ margin: "12px 0" }}>
      {/* 元の画像を見比べられるよう、端末内の一時URLを表示する。 */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={selected.preview} alt="取り込むレシピの元画像" style={{ display: "block", maxWidth: "100%", maxHeight: 320, width: "auto", objectFit: "contain", borderRadius: 8, background: "white" }} />
      <figcaption style={noteStyle}>元の写真と、下の入力欄の分量・人数・作り方を見比べてください。</figcaption>
    </figure>}
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <button style={buttonAppearance(cannotRead)} type="button" disabled={cannotRead} onClick={() => void read()}>{busy ? "読み取っています…" : "読み取る"}</button>
      {busy ? <button style={buttonAppearance(false)} type="button" onClick={cancel}>読み取りを中止</button> : selected ? <button style={buttonAppearance(disabled)} type="button" disabled={disabled} onClick={() => { setSelected(null); setDraft(null); setApplied(false); setError(""); setNotice(""); if (input.current) input.current.value = ""; }}>写真を外す</button> : null}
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
