import { useState } from "react";
import { DinnerServingsControl } from "../../shared/DinnerServingsControl";
import { RecipeIngredients } from "../../shared/RecipeIngredients";
import { buildDinnerDisplay } from "../../shared/dinnerDisplay";
import { resolveDinnerServingState, type DinnerServingState } from "../../shared/dinnerServings";
import { TodaySteps } from "./ContentSections";
import { saveTodayDinnerServings, type TodaySnapshot } from "./today";

export function MobileTodayDinner({ snapshot, accessToken, online, onSaved }: {
  snapshot: TodaySnapshot;
  accessToken: string;
  online: boolean;
  onSaved: (state: DinnerServingState) => void;
}) {
  const [preview, setPreview] = useState<DinnerServingState | null>(null);
  const dinner = snapshot.today.dinner;
  const state = snapshot.dinnerServingState ?? (snapshot.familySize ? resolveDinnerServingState(snapshot.familySize) : null);
  const active = preview ?? state;
  const display = buildDinnerDisplay(dinner, active?.servings ?? dinner.servingsBase ?? 1);
  const hasIngredients = dinner.seasonings.length > 0;
  const mainKnown = typeof dinner.servingsBase === "number" && Number.isFinite(dinner.servingsBase) && dinner.servingsBase > 0;
  const sideUnknown = (dinner.hasSeparateSide ?? Boolean(dinner.sideSteps?.length))
    && !(typeof dinner.sideServingsBase === "number" && Number.isFinite(dinner.sideServingsBase) && dinner.sideServingsBase > 0);
  const quantityLabel = mainKnown && active ? `${active.servings}人分${sideUnknown ? "・副菜は元の分量" : ""}` : "元の分量（人数未確認）";
  return <section className="today-card"><p className="section-tag">夜ごはん</p>
    <h2>{dinner.dinner}</h2>
    {dinner.side && <p className="today-side">副菜：{dinner.side}</p>}
    {dinner.totalMin !== undefined && <p className="today-time">目安 {dinner.totalMin}分</p>}
    {state && hasIngredients && <DinnerServingsControl state={state} disabled={!online} onPreview={setPreview}
      onSave={async familySize => {
        const saved = await saveTodayDinnerServings(accessToken, snapshot.today.date, familySize);
        onSaved(saved);
        return saved;
      }} />}
    {hasIngredients && <div className="today-steps"><h3>材料・調味料（{quantityLabel}{preview ? "・未保存" : ""}）</h3>
      {!state && <p className="read-only-note">人数の設定を確認できないため、元レシピの分量を表示しています。</p>}
      <RecipeIngredients lines={display.ingredients} />
    </div>}
    {display.warnings.map(warning => <p key={warning} className="read-only-note">{warning}</p>)}
    <TodaySteps title="作ること" steps={display.evening} />
    <TodaySteps title="副菜の手順" steps={display.sideSteps} />
  </section>;
}
