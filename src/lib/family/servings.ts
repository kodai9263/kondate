export type FamilySize = {
  adultCount: number;
  childCount: number;
};

export const defaultFamilySize: FamilySize = { adultCount: 2, childCount: 3 };
export const childServingRatio = 0.6;
export const defaultShoppingDay = 6;
export const shoppingWeekdays = ["日", "月", "火", "水", "木", "金", "土"] as const;

const quantityPattern = String.raw`(?:\d+\/\d+|\d+(?:\.\d+)?)`;
const postfixUnits = "kg|ml|mL|cc|切れ|パック|カップ|個|本|枚|袋|缶|瓶|箱|丁|株|房|束|玉|斤|かけ|L|g";

export function normalizeFamilySize(value?: Partial<FamilySize> | null): FamilySize {
  const adultCount = Number.isInteger(value?.adultCount) ? Number(value?.adultCount) : defaultFamilySize.adultCount;
  const childCount = Number.isInteger(value?.childCount) ? Number(value?.childCount) : defaultFamilySize.childCount;
  return {
    adultCount: Math.min(10, Math.max(1, adultCount)),
    childCount: Math.min(10, Math.max(0, childCount)),
  };
}

export function normalizeShoppingDay(value: unknown) {
  const day = Number(value);
  return Number.isInteger(day) && day >= 0 && day <= 6 ? day : defaultShoppingDay;
}

export function formatShoppingDay(value: unknown) {
  return shoppingWeekdays[normalizeShoppingDay(value)];
}

export function getAdultEquivalent({ adultCount, childCount }: FamilySize) {
  return adultCount + childCount * childServingRatio;
}

export function getFamilyScale(familySize: FamilySize) {
  return getAdultEquivalent(familySize) / getAdultEquivalent(defaultFamilySize);
}

export function formatFamilyLabel({ adultCount, childCount }: FamilySize) {
  return childCount > 0 ? `大人${adultCount}人・子ども${childCount}人` : `大人${adultCount}人`;
}

export function formatServingLabel(familySize: FamilySize) {
  const equivalent = formatDecimal(getAdultEquivalent(familySize));
  return `${formatFamilyLabel(familySize)}（${equivalent}人前相当）`;
}

export function scaleQuantityText(text: string, familySize: FamilySize) {
  const scale = getFamilyScale(familySize);
  if (Math.abs(scale - 1) < 0.001) return text;

  const withPostfixUnits = text.replace(
    new RegExp(`(${quantityPattern})\\s*(${postfixUnits})`, "g"),
    (_match, raw: string, unit: string) => `${formatScaledQuantity(parseQuantity(raw), unit, scale, raw.includes("/"))}${unit}`,
  );

  return withPostfixUnits.replace(
    new RegExp(`(大さじ|小さじ)(${quantityPattern})`, "g"),
    (_match, unit: string, raw: string) => `${unit}${formatQuarterQuantity(parseQuantity(raw) * scale)}`,
  );
}

/** 調理用の分量。買い物用の「袋・個単位の切り上げ」は行わない。 */
export function scaleRecipeIngredient(text: string, servings: number, baseServings = 4) {
  if (!Number.isFinite(servings) || !Number.isFinite(baseServings) || servings <= 0 || baseServings <= 0) return text;
  const scale = servings / baseServings;
  if (Math.abs(scale - 1) < 0.00001) return text;
  const digits = String.raw`[0-9０-９]+`;
  const amount = String.raw`(?:${digits}(?:と|\s+)${digits}[/／]${digits}|${digits}[/／]${digits}|${digits}(?:[.．]${digits})?)`;
  const rangeSeparator = String.raw`[〜～~–−-]`;
  const amountRange = String.raw`${amount}(?:\s*${rangeSeparator}\s*${amount})?`;
  const units = `${postfixUnits}|合|尾|片|cm|皿分`;
  const convert = (raw: string, spoon = false) => {
    const normalized = raw.normalize("NFKC");
    const parts = normalized.split(/と|\s+/);
    const value = parts.reduce((sum, part) => sum + parseQuantity(part), 0) * scale;
    if (!Number.isFinite(value)) return raw;
    if (spoon || normalized.includes("/")) {
      for (let denominator = 1; denominator <= 64; denominator += 1) {
        const numerator = Math.round(value * denominator);
        if (Math.abs(numerator / denominator - value) > 0.00001) continue;
        const whole = Math.floor(numerator / denominator);
        const remainder = numerator % denominator;
        if (!remainder) return String(whole);
        const fraction = `${remainder}/${denominator}`;
        return whole ? `${whole}と${fraction}` : fraction;
      }
    }
    return Number(value.toFixed(3)).toString();
  };
  const convertRange = (raw: string, spoon = false) => raw.split(new RegExp(`(\\s*${rangeSeparator}\\s*)`))
    .map((part, index) => index % 2 ? part : convert(part, spoon)).join("");
  const protectedNotes = ingredientReferenceNotes(text, amountRange, units);
  // 先に片方だけを置き換えず、範囲の両端とさじ表記を一度の走査で換算する。
  return text.replace(new RegExp(`(大さじ|小さじ)(各)?\\s*(${amountRange})(?![0-9０-９/／.．と]|\\s*${rangeSeparator}|\\s+${digits}[/／])|(${amountRange})\\s*(${units})`, "g"),
    (match, spoon: string | undefined, each: string | undefined, spoonAmount: string | undefined, postfixAmount: string | undefined, unit: string | undefined, offset: number) => {
      if (protectedNotes.some(([start, end]) => offset >= start && offset < end)) return match;
      const before = text.slice(Math.max(0, offset - 16), offset);
      const after = text.slice(offset + match.length);
      // 長ねぎ5cmなど使用量の長さだけを換算し、切る大きさや鍋の油・水の深さは保つ。
      if (unit === "cm" && (/(?:厚さ|直径|幅|長さ|深さ|水深|底から|高さ)\s*$/.test(before)
        || /^\s*(?:角|幅|厚|長さ|深さ|間隔|に切|に刻|の角切り|の厚さ|の幅)/.test(after))) return match;
      return spoon ? `${spoon}${each ?? ""}${convertRange(spoonAmount!, true)}` : `${convertRange(postfixAmount!)}${unit}`;
    });
}

/** 1人あたり・1本あたりの目安は、使う総量と混ぜて換算しない。 */
function ingredientReferenceNotes(text: string, amountRange: string, units: string) {
  const ranges: Array<[number, number]> = [];
  const stack: number[] = [];
  const hasAmount = new RegExp(`(?:${amountRange})\\s*(?:${units})|(?:大さじ|小さじ)\\s*(?:${amountRange})`);
  for (let index = 0; index < text.length; index++) {
    if (text[index] === "（" || text[index] === "(") stack.push(index);
    if ((text[index] !== "）" && text[index] !== ")") || !stack.length) continue;
    const start = stack.pop()!;
    const note = text.slice(start + 1, index).normalize("NFKC").trim();
    const before = text.slice(0, start).split(/[・、\n]/).at(-1) ?? "";
    const after = text.slice(index + 1).split(/[・、\n]/)[0];
    const perPerson = /^(?:1|一)(?:人|回)/.test(note);
    const perUnit = /^(?:1|一)(?:本|枚|個|袋|缶|切れ|束|丁|パック|玉|尾|かけ|カップ|皿)\s*(?:約)?[0-9]/.test(note)
      && (hasAmount.test(before) || hasAmount.test(after));
    if (perPerson || perUnit || /あたり|当たり|につき/.test(note)) ranges.push([start, index + 1]);
  }
  // 括弧を使わずに書かれた「1本あたり約150g」も目安として保つ。
  for (const match of text.matchAll(new RegExp(`${amountRange}\\s*(?:${units}|人|回)(?:あたり|当たり|につき)[^・、。\\n]*`, "g"))) {
    ranges.push([match.index!, match.index! + match[0].length]);
  }
  return ranges;
}

export function getRecipeServings(familySize: FamilySize) {
  return Math.max(1, Math.ceil(getAdultEquivalent(familySize)));
}

function parseQuantity(raw: string) {
  if (!raw.includes("/")) return Number(raw);
  const [numerator, denominator] = raw.split("/").map(Number);
  return numerator / denominator;
}

function formatScaledQuantity(value: number, unit: string, scale: number, wasFraction: boolean) {
  const scaled = value * scale;
  if (unit === "g" || unit === "ml" || unit === "mL" || unit === "cc") return String(Math.max(10, Math.ceil(scaled / 10) * 10));
  if (unit === "kg" || unit === "L") return formatDecimal(Math.max(0.1, Math.ceil(scaled * 10) / 10));
  if (unit === "カップ" || wasFraction) return formatQuarterQuantity(scaled, false);
  return String(Math.max(1, Math.ceil(scaled)));
}

function formatQuarterQuantity(value: number, roundUp = true) {
  const quarters = Math.max(1, roundUp ? Math.ceil(value * 4) : Math.round(value * 4));
  const whole = Math.floor(quarters / 4);
  const remainder = quarters % 4;
  if (remainder === 0) return String(whole);
  const fraction = remainder === 1 ? "1/4" : remainder === 2 ? "1/2" : "3/4";
  return whole === 0 ? fraction : `${whole}と${fraction}`;
}

function formatDecimal(value: number) {
  return Number(value.toFixed(1)).toString();
}
