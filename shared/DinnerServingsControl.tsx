"use client";

import { useId, useRef, useState, type CSSProperties } from "react";
import { formatFamilyLabel, type FamilySize } from "../src/lib/family/servings";
import { resolveDinnerServingState, type DinnerServingState } from "./dinnerServings";

const buttonStyle: CSSProperties = { minHeight: 44, padding: "8px 12px", border: "1px solid #d9c9ba", borderRadius: 8, background: "white", color: "#654b32", fontSize: 14, fontFamily: "inherit" };
const selectStyle: CSSProperties = { display: "block", width: "100%", minHeight: 44, marginTop: 6, padding: "8px 10px", border: "1px solid #d9c9ba", borderRadius: 8, background: "white", color: "#352d26", fontSize: 16 };

/** 普段は設定人数を使い、必要な日だけ人数の編集欄を開く。 */
export function DinnerServingsControl({ state, disabled = false, onPreview, onSave }: {
  state: DinnerServingState;
  disabled?: boolean;
  onPreview: (state: DinnerServingState | null) => void;
  onSave: (familySize: FamilySize | null) => Promise<DinnerServingState>;
}) {
  const editorId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(state.familySize);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function changeDraft(next: FamilySize) {
    setDraft(next);
    setError("");
    setNotice("");
    onPreview(resolveDinnerServingState(state.defaultFamilySize, next));
  }

  async function save(value: FamilySize | null) {
    if (saving.current || disabled) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await onSave(value);
      setDraft(saved.familySize);
      setEditing(false);
      onPreview(null);
      setNotice(saved.override ? "今日の人数を保存しました。" : "設定の人数に戻しました。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "人数を保存できませんでした。接続を確認してもう一度お試しください。");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <section aria-label="今日の夕食の人数" style={{ margin: "16px 0", padding: "12px 14px", border: "1px solid #e8e0d4", borderRadius: 10, background: "#fffcf7", fontSize: 14, lineHeight: 1.7 }}>
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
      <div><strong>{state.override ? "今日だけの人数" : "設定の人数"}</strong><div>{formatFamilyLabel(state.familySize)}</div></div>
      {!editing && <button type="button" style={buttonStyle} aria-expanded={false} aria-controls={editorId} disabled={disabled || busy}
        onClick={() => { setDraft(state.familySize); setEditing(true); setError(""); setNotice(""); }}>今日の人数を変更</button>}
    </div>
    {editing && <div id={editorId}>
      <p style={{ margin: "10px 0", fontSize: 13 }}>この日の夕食と買い物に反映します。普段の家族人数は変わりません。</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <label>大人<select aria-label="今日の大人の人数" style={selectStyle} value={draft.adultCount} disabled={disabled || busy}
          onChange={event => changeDraft({ ...draft, adultCount: Number(event.target.value) })}>
          {Array.from({ length: 10 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}人</option>)}
        </select></label>
        <label>子ども<select aria-label="今日の子どもの人数" style={selectStyle} value={draft.childCount} disabled={disabled || busy}
          onChange={event => changeDraft({ ...draft, childCount: Number(event.target.value) })}>
          {Array.from({ length: 11 }, (_, index) => <option key={index} value={index}>{index}人</option>)}
        </select></label>
      </div>
      <p style={{ margin: "8px 0", fontSize: 12, color: "#6f6258" }}>子どもは大人の0.6人前で計算します。下の分量は変更のプレビューです。</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        <button type="button" disabled={disabled || busy} style={{ ...buttonStyle, background: "#654b32", color: "white" }} onClick={() => void save(draft)}>{busy ? "保存中…" : "今日だけ保存"}</button>
        <button type="button" disabled={busy} style={buttonStyle} onClick={() => { setEditing(false); setError(""); onPreview(null); }}>キャンセル</button>
        {state.override && <button type="button" disabled={disabled || busy} style={buttonStyle} onClick={() => void save(null)}>設定の人数に戻す</button>}
      </div>
    </div>}
    {disabled && <p style={{ margin: "8px 0 0", fontSize: 12 }}>人数の変更には接続が必要です。</p>}
    {error && <p role="alert" style={{ color: "#a33030", margin: "10px 0 0" }}>{error}</p>}
    {notice && <p role="status" style={{ margin: "10px 0 0" }}>{notice}</p>}
  </section>;
}
