import { scaleRecipeIngredient } from "../src/lib/family/servings";
import { parseRecipeIngredientHeading } from "./recipeIngredientGroups";

export type DinnerDisplayInput = {
  seasonings: string[];
  evening: string[];
  sideSteps?: string[];
  servingsBase?: number;
  sideServingsBase?: number;
  hasSeparateSide?: boolean;
};

type SeasoningReference = { symbol: string; heading: string; lines: string[] };
const referencePattern = /[☆★●○◎△▲■□◆◇]|(?<![A-Za-z0-9菜°])(?:副菜)?[A-ZＡ-Ｚ](?=\s*(?:[（）()【】をのとにで、・]|\]|$))/gu;
const digits = String.raw`[0-9０-９]+`;
const amountPattern = String.raw`(?:${digits}(?:と|\s+)${digits}[/／]${digits}|${digits}[/／]${digits}|${digits}(?:[.．]${digits})?)`;
const amountRange = String.raw`${amountPattern}(?:\s*[〜～~–−-]\s*${amountPattern})?`;
const measurePattern = String.raw`(?:(?:大さじ|小さじ)\s*${amountRange}|${amountRange}\s*(?:kg|ml|mL|cc|切れ|パック|カップ|個|本|枚|袋|缶|瓶|箱|丁|株|房|束|玉|斤|かけ|合|尾|片|L|g))`;

/** 保存原文とチェック項目の順序を保ち、今日の人数に合わせた表示だけを作る。 */
export function buildDinnerDisplay(dinner: DinnerDisplayInput, servings: number) {
  const warnings = new Set<string>();
  const mainBase = validServings(dinner.servingsBase);
  const sideBase = validServings(dinner.sideServingsBase);
  const separateSide = dinner.hasSeparateSide ?? Boolean(sideBase || dinner.sideSteps?.length);
  const isSide = (line: string) => separateSide && /^【副菜(?:】|[A-ZＡ-Ｚ]\s*[:：])/.test(line);
  const baseForLine = (line: string) => isSide(line) ? sideBase : mainBase;
  if (!mainBase && dinner.seasonings.some(line => line.trim() && !isSide(line))) {
    warnings.add("元レシピの人数が不明のため、主菜の分量は元のまま表示しています。");
  }
  if (separateSide && !sideBase && dinner.seasonings.some(isSide)) {
    warnings.add("副菜の元レシピの人数が不明のため、副菜の分量は元のまま表示しています。");
  }
  function scaleIngredient(text: string, base: number | undefined) {
    if (!base) return text;
    if (Math.abs(servings / base - 1) >= 0.00001 && hasUncertainRange(text)) {
      warnings.add("分量の範囲を確認できない材料があります。その行は元の分量を表示しています。");
      return text;
    }
    return scaleRecipeIngredient(text, servings, base);
  }
  const scaled = dinner.seasonings.map(line => {
    const base = baseForLine(line);
    return scaleIngredient(line, base);
  });
  const mainLines = scaled.filter((_, index) => !isSide(dinner.seasonings[index]));
  const sideLines = scaled.filter((_, index) => isSide(dinner.seasonings[index])).map(stripSidePrefix);
  const mainReferences = collectReferences(mainLines);
  const sideReferences = collectReferences(sideLines);
  const mainOriginal = dinner.seasonings.filter(line => !isSide(line));
  const sideOriginal = dinner.seasonings.filter(isSide).map(stripSidePrefix);

  function displaySteps(steps: string[], references: SeasoningReference[], originals: string[], base: number | undefined) {
    return steps.map(step => {
      // 全量の括弧以外は、材料欄の名前・元の量が一致する場合だけ換算する。
      const converted = base ? transformTotals(step,
        text => scaleIngredient(text, base),
        text => scaleMatchingIngredientAmounts(text, originals, servings, base, warnings),
      ) : step;
      const symbols = [...new Set([...converted.matchAll(referencePattern)].map(match => match[0].normalize("NFKC")))];
      let result = converted;
      for (const symbol of symbols) {
        const group = resolveReference(references, symbol);
        if (!group) {
          warnings.add(`${symbol}に対応する調味料の区分・分量を確認してください。対応が曖昧なため記号を残しています。`);
          continue;
        }
        const latin = /[A-Z]$/.exec(symbol)?.[0];
        const marker = latin ? `${symbol.startsWith("副菜") ? "副菜" : ""}[${latin}${String.fromCharCode(latin.charCodeAt(0) + 0xfee0)}]` : escapePattern(symbol);
        const pattern = new RegExp(`${latin ? "(?<![A-Za-z0-9菜°])" : ""}${marker}${latin ? "(?=\\s*(?:[（）()【】をのとにで、・]|\\]|$))" : ""}(?:[（(]${escapePattern(group.heading)}[）)])?`, "gu");
        result = result.replace(pattern, () => `${displayHeading(group)}（全量：${group.lines.join("、")}）`);
      }
      return result;
    });
  }

  const evening = displaySteps(dinner.evening, mainReferences, mainOriginal, mainBase);
  const sideSteps = displaySteps(dinner.sideSteps ?? [], sideReferences, sideOriginal, sideBase);
  const ingredients = scaled.map((line, index) => {
    const side = isSide(dinner.seasonings[index]);
    const prefix = side && line.startsWith("【副菜】") ? "【副菜】" : "";
    const parsed = parseHeadingPrefix(prefix ? stripSidePrefix(line) : line);
    if (!parsed?.symbol) return line;
    const group = resolveReference(side ? sideReferences : mainReferences, parsed.symbol);
    if (!group) return line;
    const heading = displayHeading(group);
    return `【${prefix ? `副菜の${heading}` : heading}】${parsed.content}`;
  });
  return { ingredients, evening, sideSteps, warnings: [...warnings] };
}

function validServings(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function hasUncertainRange(text: string) {
  for (const match of text.matchAll(new RegExp(`${amountPattern}\\s*[〜～~–−-]`, "gu"))) {
    const tail = text.slice(match.index! + match[0].length).trimStart();
    if (!new RegExp(`^${amountPattern}`, "u").test(tail)) return true;
  }
  return false;
}

function stripSidePrefix(line: string) {
  return line.replace(/^【副菜】/, "");
}

function parseHeadingPrefix(line: string) {
  const match = /^\s*(【([^】]+)】)\s*(.*)$/.exec(line);
  if (!match) return null;
  const scoped = /^副菜([A-ZＡ-Ｚ])\s*[:：]\s*(.+)$/.exec(match[2]);
  const parsed = scoped ? { symbol: `副菜${scoped[1].normalize("NFKC")}`, heading: scoped[2].trim() }
    : parseRecipeIngredientHeading(match[1]);
  return parsed ? { ...parsed, content: match[3] } : null;
}

function collectReferences(lines: string[]) {
  const groups: SeasoningReference[] = [];
  const inlineGroups = new Map<string, SeasoningReference>();
  let current: SeasoningReference | undefined;
  for (const line of lines) {
    const parsed = parseHeadingPrefix(line);
    if (parsed) {
      current = undefined;
      if (!parsed.symbol) continue;
      if (parsed.content) {
        // 旧形式の複数行のAはまとめる。別名や見出し形式との重複は曖昧なまま残す。
        const key = JSON.stringify([parsed.symbol, parsed.heading]);
        let group = inlineGroups.get(key);
        if (!group) {
          group = { symbol: parsed.symbol, heading: parsed.heading, lines: [] };
          groups.push(group);
          inlineGroups.set(key, group);
        }
        group.lines.push(parsed.content);
      } else {
        current = { symbol: parsed.symbol, heading: parsed.heading, lines: [] };
        groups.push(current);
      }
    } else if (current && line.trim()) current.lines.push(line.trim());
  }
  return groups;
}

function resolveReference(groups: SeasoningReference[], symbol: string) {
  const matches = groups.filter(group => group.symbol === symbol);
  if (matches.length !== 1) return null;
  const group = matches[0];
  return group.lines.length && !/要確認|不明|判読/.test(group.heading)
    && group.lines.every(line => !/要確認|不明|判読/.test(line) && /[0-9０-９¼½¾]|少々|適量/.test(line)) ? group : null;
}

function displayHeading(group: SeasoningReference) {
  return group.heading === `${group.symbol}の調味料` ? "調味料" : group.heading;
}

/** 入れ子の注記を含めて「全量」の括弧を切り出し、二重換算を避ける。 */
function transformTotals(text: string, transformTotal: (text: string) => string, transformOutside: (text: string) => string) {
  let result = "";
  let offset = 0;
  for (const match of text.matchAll(/[（(]全量[:：]/gu)) {
    if (match.index! < offset) continue;
    const start = match.index!;
    let depth = 1;
    let end = start + match[0].length;
    for (; end < text.length; end++) {
      if (text[end] === "（" || text[end] === "(") depth++;
      if (text[end] === "）" || text[end] === ")") depth--;
      if (!depth) break;
    }
    if (depth) continue;
    result += transformOutside(text.slice(offset, start)) + match[0]
      + transformTotal(text.slice(start + match[0].length, end)) + text[end];
    offset = end + 1;
  }
  return result + transformOutside(text.slice(offset));
}

function scaleMatchingIngredientAmounts(text: string, ingredients: string[], servings: number, base: number, warnings: Set<string>) {
  if (Math.abs(servings / base - 1) < 0.00001) return text;
  if (/(?:[0-9０-９一]人|[0-9０-９一]回|ずつ|あたり|当たり|のうち|残り|半量|半分|分け|その回)/.test(text)) {
    if (new RegExp(measurePattern, "u").test(text)) warnings.add("手順に材料欄と一致しない分量があります。材料欄の人数換算後の量と照らし合わせてください。");
    return text;
  }
  const quantities = new Map<string, { name: string; original: string; scaled: string }>();
  for (const line of ingredients) {
    for (const ingredient of line.replace(/【[^】]+】/g, "").split(/[・、]/)) {
      const match = new RegExp(`^\\s*([^0-9０-９（）()]+?)\\s*(${measurePattern})`).exec(ingredient);
      if (!match) continue;
      const name = match[1].trim();
      if (!name || /各$/.test(name)) continue;
      quantities.set(JSON.stringify([name, match[2]]), { name, original: match[2], scaled: scaleRecipeIngredient(match[2], servings, base) });
    }
  }
  let result = text;
  const replaced: string[] = [];
  for (const { name, original, scaled } of quantities.values()) {
    const pattern = new RegExp(`(${escapePattern(name)}\\s*)${escapePattern(original)}(?![0-9０-９.．/／と〜～~–−-]|\\s+${digits}[/／])`, "gu");
    result = result.replace(pattern, (_, prefix: string) => {
      // 置換済みの数量が別の元分量と一致しても、もう一度換算しない。
      const token = `\u0000${replaced.length}\u0000`;
      replaced.push(`${prefix}${scaled}`);
      return token;
    });
  }
  if (new RegExp(measurePattern, "u").test(result)) warnings.add("手順に材料欄と一致しない分量があります。材料欄の人数換算後の量と照らし合わせてください。");
  return result.replace(/\u0000(\d+)\u0000/g, (_, index: string) => replaced[Number(index)]);
}

function escapePattern(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
