import { describe, expect, it, vi, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { expandRecipeSeasoningReferences, parseRecipeIngredientHeading, splitRecipeIngredientSections } from "../shared/recipeIngredientGroups";
import { RecipeIngredients, RecipeStepText } from "../shared/RecipeIngredients";
import { extractRecipeFromPhoto } from "@/lib/recipes/photoImport";
import { parseIngredientLine } from "@/lib/shopping/ingredients";
import { RecipeCookingGuide } from "@/components/features/recipes/RecipeCookingGuide";

// ユーザー提供画像の材料と記号を、個人情報のない回帰データとして使用する。
const ingredients = [
  "蕎麦［乾麺］ 1束（90g）", "油揚げ 1/2枚（10g）", "長ねぎ 5cm（15g）",
  "【☆：油揚げ用調味料】", "水 100ml", "みりん 大さじ1", "砂糖 小さじ1", "しょうゆ 大さじ1/2",
  "【★：つゆ】", "水 300ml", "みりん 大さじ2", "しょうゆ 大さじ2", "和風顆粒だし 小さじ1/4",
].join("\n");
const steps = "小鍋に☆を入れて混ぜ、油揚げを加える。煮立ったら裏返し、弱火で5分煮る。\n別の鍋に★を入れ、中火で熱する。煮立ったら火を止める。";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("写真の用途別調味料", () => {
  it("白星と黒星を別の区分として保持し、それぞれの手順へ正しい分量を展開する", () => {
    const sections = splitRecipeIngredientSections(ingredients.split("\n"));
    expect(sections.map(group => [group.heading, group.symbol, group.lines.length])).toEqual([[null, null, 3], ["油揚げ用調味料", "☆", 4], ["つゆ", "★", 4]]);
    const result = expandRecipeSeasoningReferences(ingredients, steps);
    const [fried, soup] = result.steps.split("\n");
    expect(fried).toBe("小鍋に油揚げ用調味料（全量：水 100ml、みりん 大さじ1、砂糖 小さじ1、しょうゆ 大さじ1/2）を入れて混ぜ、油揚げを加える。煮立ったら裏返し、弱火で5分煮る。");
    expect(soup).toContain("つゆ（全量：水 300ml、みりん 大さじ2、しょうゆ 大さじ2、和風顆粒だし 小さじ1/4）");
    expect(soup).not.toContain("砂糖");
    expect(result.warnings).toEqual([]);
  });
  it("同じ材料を合算せず、買い物集計に見出しを食材として渡さない", () => {
    const parsed = ingredients.split("\n").flatMap(parseIngredientLine);
    expect(parsed.filter(item => item.name === "水").map(item => item.amount)).toEqual([100, 300]);
    expect(parsed.filter(item => item.name === "醤油").map(item => item.amount)).toEqual([0.5, 2]);
    expect(parsed).toHaveLength(11);
    expect(parsed.some(item => /☆|★|つゆ|調味料/.test(item.name))).toBe(false);
  });
  it("実写真で返された区切り文字なしの見出しとcc表記を保持する", () => {
    const actual = ingredients.replaceAll("☆：", "☆").replaceAll("★：", "★").replaceAll("ml", "cc");
    const value = expandRecipeSeasoningReferences(actual, steps);
    expect(value.warnings).toEqual([]);
    expect(value.steps).toContain("油揚げ用調味料（全量：水 100cc、みりん 大さじ1、砂糖 小さじ1、しょうゆ 大さじ1/2）");
    expect(value.steps).toContain("つゆ（全量：水 300cc、みりん 大さじ2、しょうゆ 大さじ2、和風顆粒だし 小さじ1/4）");
    expect(renderToStaticMarkup(<RecipeIngredients lines={actual.split("\n")} />)).toContain(">つゆ</h3>");
  });
  it("半量・残り・順序・時間を変えず、記載の分量が全量であることを示す", () => {
    const value = expandRecipeSeasoningReferences(ingredients, "★の半量を入れ、2分煮る。残りの★を少しずつ加える。");
    expect(value.steps).toContain("つゆ（全量：水 300ml");
    expect(value.steps).toContain("）の半量を入れ、2分煮る。残りのつゆ（全量：");
    expect(value.steps).toContain("）を少しずつ加える。");
    expect(value.steps).not.toContain("150ml");
  });
  it.each([
    ["【★：つゆ】\n水 300ml\n【★：たれ】\nしょうゆ 大さじ1", "重複記号"],
    ["【★：つゆ】", "空の区分"],
    ["水 300ml", "見出しなし"],
    ["【★：つゆ】\n水（分量要確認）", "不明の分量"],
    ["【★：つゆ】\n水", "分量なし"],
    ["【★：つゆ（区分要確認）】\n水 300ml", "対応が不明"],
  ])("%s：%sは推測で展開せず確認を促す", (text) => {
    const value = expandRecipeSeasoningReferences(text, "★を入れる。");
    expect(value.steps).toBe("★を入れる。");
    expect(value.warnings).toHaveLength(1);
  });
  it("記号のない用途別材料や通常のレシピはそのまま扱う", () => {
    expect(parseRecipeIngredientHeading("【仕上げ用】")).toEqual({ heading: "仕上げ用", symbol: null });
    expect(parseRecipeIngredientHeading("【BBQソース】")?.symbol).toBeNull();
    expect(parseRecipeIngredientHeading("【主菜】キャベツ 100g")).toBeNull();
    expect(expandRecipeSeasoningReferences("水 300ml", "600Wで温める。ビタミンAを含む。").steps).toBe("600Wで温める。ビタミンAを含む。");
    expect(expandRecipeSeasoningReferences("【Ａ：たれ】\nしょうゆ 大さじ1", "Ａを入れる").steps).toContain("たれ（全量：しょうゆ 大さじ1）");
  });
  it("展開で保存上限を超える場合は、黙って末尾を切らず警告を返す", () => {
    const value = expandRecipeSeasoningReferences(ingredients, "★を混ぜる。".repeat(120));
    expect(value.steps).toBe("★を混ぜる。".repeat(120));
    expect(value.warnings.join()).toContain("長すぎる");
  });
  it("共有表示は用途別見出しと全材料を表示し、原文の分量を変えない", () => {
    const html = renderToStaticMarkup(<RecipeIngredients lines={ingredients.split("\n")} />);
    expect(html).toContain(">油揚げ用調味料</h3>");
    expect(html).toContain(">つゆ</h3>");
    expect(html.match(/>水</g)).toHaveLength(2);
    expect(html).toContain("100ml"); expect(html).toContain("300ml");
    expect(html).not.toContain("【");
    const text = "つゆ（全量：水 300ml）を入れる。";
    expect(renderToStaticMarkup(<RecipeStepText text={text} />)).toContain("<mark");
  });
  it("Web詳細でも材料の区分と展開済み手順を一緒に表示する", () => {
    const value = expandRecipeSeasoningReferences(ingredients, steps);
    const html = renderToStaticMarkup(<RecipeCookingGuide ingredients={ingredients.split("\n")} steps={value.steps.split("\n")} morning={[]} baseServings={1} />);
    expect(html).toContain(">油揚げ用調味料</h3>");
    expect(html).toContain("みりん 大さじ1");
    expect(html).toContain("みりん 大さじ2");
    expect(html).not.toContain("☆を"); expect(html).not.toContain("★を");
  });
  it("2枚を読み取るAPIから、入力欄へそのまま反映できる展開済み下書きを返す", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-placeholder");
    const provider = { isRecipe: true, name: "そば", ingredients, steps, servings: 1, cookMinutes: null, proteinSource: "noodle", warnings: [] };
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(provider) }] }] }));
    vi.stubGlobal("fetch", fetchMock);
    const image = `data:image/png;base64,${Buffer.from([137,80,78,71,13,10,26,10]).toString("base64")}`;
    const value = await extractRecipeFromPhoto([image, image]);
    expect(value.ingredients).toBe(ingredients);
    expect(value.steps).toContain("油揚げ用調味料（全量：水 100ml");
    expect(value.steps).toContain("つゆ（全量：水 300ml");
    expect(value.cookMinutes).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
