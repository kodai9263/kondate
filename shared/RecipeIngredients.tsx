import type { ReactNode } from "react";
import { splitRecipeIngredientSections } from "./recipeIngredientGroups";

/** WebとiPhoneで、同じ材料欄の用途別見出しを表示する。 */
export function RecipeIngredients({ lines }: { lines: string[] }) {
  const sections = splitRecipeIngredientSections(lines);
  return <div>{sections.map((section, index) => <div key={index}>
    {section.heading && <h3 style={{ margin: "20px 0 4px", padding: "10px 12px", background: "#f3ecdf", color: "#654b32", borderRadius: 8, fontSize: 14, lineHeight: 1.7 }}>{section.heading}</h3>}
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{section.lines.map((line, lineIndex) => {
      const parts = /^(.+?)(?:\s*：\s*|\s+)((?:[0-9０-９¼½¾]|大さじ|小さじ|少々|適量).*)$/u.exec(line);
      return <li key={lineIndex} style={{ display: "flex", justifyContent: "space-between", gap: 16, margin: 0, padding: "11px 0", borderBottom: "1px solid #e8e0d4", fontSize: 15, lineHeight: 1.8, overflowWrap: "anywhere" }}>
        {parts ? <><span>{parts[1]}</span><span style={{ textAlign: "right", flexShrink: 0, maxWidth: "60%" }}>{parts[2]}</span></> : <span>{line}</span>}
      </li>;
    })}</ul>
  </div>)}</div>;
}

export function RecipeStepText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let offset = 0;
  // 読み取り時に明示した分量だけを強調し、材料や手順を表示時に書き換えない。
  for (const match of text.matchAll(/（全量：[^\n]+?）/gu)) {
    parts.push(text.slice(offset, match.index));
    parts.push(<mark key={match.index} style={{ background: "#f7eddc", color: "inherit", padding: "2px 0", boxDecorationBreak: "clone" }}>{match[0]}</mark>);
    offset = match.index! + match[0].length;
  }
  parts.push(text.slice(offset));
  return <>{parts}</>;
}
