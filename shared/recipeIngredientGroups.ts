export type RecipeIngredientSection = { heading: string | null; symbol: string | null; lines: string[] };

/** 見出しだけの行を区切りとして使う。食材名や用途を推測して分類しない。 */
export function parseRecipeIngredientHeading(line: string) {
  const match = /^\s*【([^】]+)】\s*$/.exec(line);
  if (!match) return null;
  const label = match[1].trim();
  const marked = /^([☆★●○◎△▲■□◆◇]|[A-ZＡ-Ｚ])\s*[:：]?\s*(.*)$/u.exec(label);
  // アルファベットで始まる普通の見出しを、記号Aなどに切り分けない。
  if (marked && (!/^[A-ZＡ-Ｚ]/u.test(label) || /^([A-ZＡ-Ｚ])(?:\s*[:：]|\s+|$)/u.test(label))) {
    return { heading: marked[2].trim() || `${marked[1]}の調味料`, symbol: marked[1].normalize("NFKC") };
  }
  return { heading: label, symbol: null };
}

export function splitRecipeIngredientSections(lines: string[]): RecipeIngredientSection[] {
  const sections: RecipeIngredientSection[] = [];
  let current: RecipeIngredientSection = { heading: null, symbol: null, lines: [] };
  for (const line of lines) {
    const heading = parseRecipeIngredientHeading(line);
    if (heading) {
      if (current.lines.length || current.heading) sections.push(current);
      current = { ...heading, lines: [] };
    } else if (line.trim()) current.lines.push(line.trim());
  }
  if (current.lines.length || current.heading) sections.push(current);
  return sections;
}

function referencedSymbols(steps: string) {
  return [...new Set([...steps.matchAll(/[☆★●○◎△▲■□◆◇]|(?<![A-Za-z0-9菜°])([A-ZＡ-Ｚ])(?=\s*(?:[（）()【】をのとにで、・]|$))/gu)]
    .map(match => match[0].normalize("NFKC")))];
}

/** 写真にある見出しと材料だけで記号を展開する。半量・残りなどの使用量は原文に残す。 */
export function expandRecipeSeasoningReferences(ingredients: string, steps: string) {
  const sections = splitRecipeIngredientSections(ingredients.split(/\r?\n/));
  const warnings: string[] = [];
  let expanded = steps;
  for (const symbol of referencedSymbols(steps)) {
    const matches = sections.filter(section => section.symbol === symbol);
    if (matches.length !== 1 || !matches[0].lines.length) {
      warnings.push(`${symbol}に対応する調味料の区分・分量を確認してください。対応が曖昧なため、作り方の記号を残しています。`);
      continue;
    }
    const group = matches[0];
    if (/要確認|不明|判読/.test(group.heading ?? "") || group.lines.some(line => /要確認|不明|判読/.test(line) || !/[0-9０-９¼½¾]|少々|適量/.test(line))) {
      warnings.push(`${symbol}（${group.heading}）の分量を確認してください。分量が不明なため、作り方の記号を残しています。`);
      continue;
    }
    const symbolPattern = /^[A-Z]$/.test(symbol) ? `[${symbol}${String.fromCharCode(symbol.charCodeAt(0) + 0xfee0)}]` : symbol;
    const pattern = /^[A-Z]$/.test(symbol)
      ? new RegExp(`(?<![A-Za-z0-9菜°])${symbolPattern}(?=\\s*(?:[（）()【】をのとにで、・]|$))`, "gu")
      : new RegExp(symbolPattern, "gu");
    // 全量を明記し、「半量」「残り」を全量投入の指示に変えない。
    const replacement = `${group.heading}（全量：${group.lines.join("、")}）`;
    expanded = expanded.replace(pattern, () => replacement);
  }
  if (expanded.length > 4000) {
    return { steps, warnings: [...warnings, "調味料の分量を含めると作り方が長すぎるため、元の記号を残しています。材料欄と照合してください。"] };
  }
  return { steps: expanded, warnings };
}
