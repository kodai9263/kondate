import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { MobileTodayDinner } from "../../mobile/src/MobileTodayDinner";
import { TodayBoard } from "@/components/features/today/TodayBoard";
import type { TodaySnapshot } from "../../mobile/src/today";
import type { PlanMeal } from "@/types/domain";

function Preview() {
  const [snapshot, setSnapshot] = useState<TodaySnapshot | null>(null);
  const [web, setWeb] = useState(false);
  const [date, setDate] = useState("2027-01-02");
  const refresh = useCallback(async () => {
    const response = await fetch(`/preview/state?date=${date}`);
    setSnapshot(await response.json());
  }, [date]);
  useEffect(() => {
    const abort = new AbortController();
    void fetch(`/preview/state?date=${date}`, { signal: abort.signal }).then(response => response.json()).then(value => {
      if (!abort.signal.aborted) setSnapshot(value);
    }).catch(() => {});
    window.addEventListener("preview-refresh", refresh);
    return () => { abort.abort(); window.removeEventListener("preview-refresh", refresh); };
  }, [date, refresh]);
  const bindings = snapshot ? { breakfast: [], morning: [],
    seasoning: snapshot.today.dinner.seasonings.map((text, index) => ({ text, stepId: `i${index}`, planEntryId: "fixture", checked: false })),
    evening: snapshot.today.dinner.evening.map((text, index) => ({ text, stepId: `s${index}`, planEntryId: "fixture", checked: false })),
  } : null;
  return <main style={{ maxWidth: 430, margin: "0 auto", padding: 16 }}>
    <nav style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
      <button type="button" onClick={() => setWeb(!web)}>{web ? "スマホ表示へ" : "Web表示へ"}</button>
      <button type="button" onClick={() => setDate(date === "2027-01-02" ? "2027-01-03" : "2027-01-02")}>日付を切り替える</button>
      <button type="button" onClick={() => void fetch("/preview/fail", { method: "POST" })}>次の保存を失敗させる</button>
    </nav>
    <p>ローカル表示確認 · {date} · 外部接続なし</p>
    {snapshot && bindings && (web ? <TodayBoard familySize={snapshot.familySize!} initialDinnerServingState={snapshot.dinnerServingState}
      today={{ ...snapshot.today, dayIndex: 0, dinner: { ...snapshot.today.dinner, prepMin: 0, dow: "土", fish: false, kids: true } } as PlanMeal} initialTaskBindings={bindings} />
      : <MobileTodayDinner key={date} snapshot={snapshot} accessToken="local-preview" online onSaved={state => {
        setSnapshot(current => current ? { ...current, dinnerServingState: state } : current);
      }} />)}
  </main>;
}

createRoot(document.getElementById("root")!).render(<Preview />);
