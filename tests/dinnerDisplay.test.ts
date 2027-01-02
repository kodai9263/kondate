import { describe, expect, it } from "vitest";
import { buildDinnerDisplay, type DinnerDisplayInput } from "../shared/dinnerDisplay";
import { expandRecipeSeasoningReferences } from "../shared/recipeIngredientGroups";
import { scaleRecipeIngredient } from "@/lib/family/servings";
import { replaceSideIngredients, resolveCustomSideSteps } from "@/lib/nutrition/sideDish";

// ユーザー提供のそば写真から保存済みの材料を、人数変更の回帰データに使う。
const soba: DinnerDisplayInput = {
  servingsBase: 1,
  seasonings: [
    "蕎麦［乾麺］ 1束（90g）", "油揚げ 1/2枚（10g）", "長ねぎ 5cm（15g）",
    "【☆油揚げ用調味料】", "水 100cc", "みりん 大さじ1", "砂糖 小さじ1", "しょうゆ 大さじ1/2",
    "【★つゆ】", "水 300cc", "みりん 大さじ2", "しょうゆ 大さじ2", "和風顆粒だし 小さじ1/4",
  ],
  evening: [
    "小鍋に☆を入れて混ぜ、油揚げを加える。弱火で5分煮る。",
    "長ねぎは1cm幅に切る。別の鍋に★を入れ、中火で熱する。",
  ],
};

describe("今日の人数に合わせた材料・調味料の表示", () => {
  it("設定人数分の材料と手順を作り、☆と★を各用途の調味料へ置き換える", () => {
    const display = buildDinnerDisplay(soba, 4);
    expect(display.ingredients).toHaveLength(soba.seasonings.length);
    expect(display.evening).toHaveLength(soba.evening.length);
    expect(display.ingredients).toContain("【油揚げ用調味料】");
    expect(display.ingredients).toContain("【つゆ】");
    expect(display.ingredients).toContain("水 400cc");
    expect(display.ingredients).toContain("水 1200cc");
    expect(display.evening[0]).toBe("小鍋に油揚げ用調味料（全量：水 400cc、みりん 大さじ4、砂糖 小さじ4、しょうゆ 大さじ2）を入れて混ぜ、油揚げを加える。弱火で5分煮る。");
    expect(display.evening[1]).toContain("長ねぎは1cm幅に切る。");
    expect(display.evening[1]).toContain("つゆ（全量：水 1200cc、みりん 大さじ8、しょうゆ 大さじ8、和風顆粒だし 小さじ1）");
    expect(display.warnings).toEqual([]);
    expect(soba.seasonings[4]).toBe("水 100cc");
    expect(soba.evening[0]).toContain("☆");
  });

  it("子どもが減った日の小数人前も材料と手順で同じ倍率にする", () => {
    const display = buildDinnerDisplay(soba, 3.2);
    expect(display.ingredients).toContain("水 320cc");
    expect(display.ingredients).toContain("水 960cc");
    expect(display.ingredients).toContain("しょうゆ 大さじ1と3/5");
    expect(display.evening[0]).toContain("水 320cc");
    expect(display.evening[1]).toContain("水 960cc");
  });

  it("写真取込ですでに展開・保存された全量も一度だけ換算する", () => {
    const saved = expandRecipeSeasoningReferences(soba.seasonings.join("\n"), soba.evening.join("\n")).steps.split("\n");
    const display = buildDinnerDisplay({ ...soba, evening: saved }, 2);
    expect(display.evening[0]).toContain("全量：水 200cc、みりん 大さじ2、砂糖 小さじ2、しょうゆ 大さじ1");
    expect(display.evening[1]).toContain("全量：水 600cc");
    expect(display.evening.join()).not.toContain("水 400cc");
    expect(display.warnings).toEqual([]);
  });

  it("半量・残り・その回の量を保持し、加熱時間・温度・濃縮倍率を変えない", () => {
    const display = buildDinnerDisplay({ ...soba, evening: ["★の半量を加えて2分煮る。残りの★はその回の分だけ加える。600W・75℃を確認。2倍濃縮を使う。"] }, 2);
    expect(display.evening[0]).toContain("）の半量を加えて2分煮る。残りのつゆ（全量：水 600cc");
    expect(display.evening[0]).toContain("）はその回の分だけ加える。600W・75℃を確認。2倍濃縮を使う。");
  });

  it("旧A形式の複数行をまとめ、重複する用途名を手順に重ねない", () => {
    const display = buildDinnerDisplay({ servingsBase: 4,
      seasonings: ["【A：主菜のたれ】醤油 大さじ2", "【A：主菜のたれ】みりん 大さじ2・砂糖 小さじ1"],
      evening: ["A（主菜のたれ）を混ぜて、Aの半量を加える"],
    }, 2);
    expect(display.ingredients).toEqual(["【主菜のたれ】醤油 大さじ1", "【主菜のたれ】みりん 大さじ1・砂糖 小さじ1/2"]);
    expect(display.evening[0]).toContain("主菜のたれ（全量：醤油 大さじ1、みりん 大さじ1・砂糖 小さじ1/2）を混ぜて");
    expect(display.evening[0]).not.toContain("）（主菜のたれ）");
    expect(display.evening[0]).toContain("）の半量を加える");
    expect(display.warnings).toEqual([]);
  });

  it("材料欄と一致する手順内の個別分量は換算し、部分使用の不明な量は推測しない", () => {
    const display = buildDinnerDisplay({ servingsBase: 2, seasonings: ["水 100ml", "みりん 大さじ1"],
      evening: ["水100mlを入れ、みりん大さじ1を加える。", "水50mlを追加する。"],
    }, 4);
    expect(display.evening[0]).toBe("水200mlを入れ、みりん大さじ2を加える。");
    expect(display.evening[1]).toBe("水50mlを追加する。");
    expect(display.warnings).toEqual(["手順に材料欄と一致しない分量があります。材料欄の人数換算後の量と照らし合わせてください。"]);
  });

  it("異なる元分量がある同じ材料でも手順内で二重換算しない", () => {
    const display = buildDinnerDisplay({ servingsBase: 1, seasonings: ["水 100ml", "水 200ml"], evening: ["水100mlを入れてから水200mlを加える。"] }, 2);
    expect(display.evening[0]).toBe("水200mlを入れてから水400mlを加える。");
  });

  it("小さじ1を1.5や1/2の一部と誤認せず、1人分の指示も一括換算しない", () => {
    const display = buildDinnerDisplay({ servingsBase: 1, seasonings: ["塩 小さじ1", "卵 1個"],
      evening: ["塩小さじ1.5を加える。", "塩小さじ1/2を加える。", "1人分ずつ卵1個を焼く。"],
    }, 2);
    expect(display.evening).toEqual(["塩小さじ1.5を加える。", "塩小さじ1/2を加える。", "1人分ずつ卵1個を焼く。"]);
    expect(display.ingredients).toEqual(["塩 小さじ2", "卵 2個"]);
    expect(display.warnings).toHaveLength(1);
  });

  it("全量の中に入れ子の注記があっても全体を正しく換算する", () => {
    const display = buildDinnerDisplay({ servingsBase: 4, seasonings: ["だし 200ml（2倍濃縮）", "しょうが 10g（1cm角）"],
      evening: ["たれ（全量：だし 200ml（2倍濃縮）、しょうが 10g（1cm角））を入れ、5分煮る。"],
    }, 2);
    expect(display.evening[0]).toBe("たれ（全量：だし 100ml（2倍濃縮）、しょうが 5g（1cm角））を入れ、5分煮る。");
  });

  it.each([undefined, 0, NaN, Infinity])("元人数 %s は推測せず元の数量を表示する", (servingsBase) => {
    const display = buildDinnerDisplay({ ...soba, servingsBase }, 4);
    expect(display.ingredients).toContain("水 100cc");
    expect(display.evening[0]).toContain("全量：水 100cc");
    expect(display.warnings).toContain("元レシピの人数が不明のため、主菜の分量は元のまま表示しています。");
  });

  it("対応が重複・不明の記号は残し、別の調味料を勝手に入れない", () => {
    const display = buildDinnerDisplay({ servingsBase: 1, seasonings: ["【☆たれ】", "水 100cc", "【☆つゆ】", "水 300cc"], evening: ["☆を入れる"] }, 2);
    expect(display.evening[0]).toBe("☆を入れる");
    expect(display.ingredients[0]).toBe("【☆たれ】");
    expect(display.warnings).toHaveLength(1);
  });

  it("別に選んだ副菜はその基準人数を使い、主菜と副菜のAを混同しない", () => {
    const side = { id: "side", name: "和え物", servingsBase: 2,
      ingredientsText: "キャベツ 100g\n【A：和え衣】酢 大さじ1", steps: ["A（和え衣）で野菜を和える"] };
    const seasonings = replaceSideIngredients("【A：たれ】醤油 大さじ2", "", "custom", side)!.split("\n");
    const display = buildDinnerDisplay({ servingsBase: 4, sideServingsBase: 2, hasSeparateSide: true,
      seasonings, evening: ["Aを混ぜる"], sideSteps: resolveCustomSideSteps(side),
    }, 2);
    expect(display.ingredients).toContain("【たれ】醤油 大さじ1");
    expect(display.ingredients).toContain("【副菜】キャベツ 100g");
    expect(display.sideSteps[0]).toBe("和え衣（全量：酢 大さじ1）で野菜を和える");
    expect(display.evening[0]).toBe("たれ（全量：醤油 大さじ1）を混ぜる");
    expect(display.warnings).toEqual([]);
  });

  it("元人数不明の別副菜にもラベルを付け、主菜の倍率を流用しない", () => {
    const side = { id: "side", name: "冷ややっこ", ingredientsText: "豆腐 1丁\n醤油 適量", steps: [] };
    const seasonings = replaceSideIngredients("肉 400g", "", "custom", side)!.split("\n");
    const display = buildDinnerDisplay({ servingsBase: 4, hasSeparateSide: true, seasonings, evening: [], sideSteps: [] }, 2);
    expect(display.ingredients).toEqual(["肉 200g", "【副菜】豆腐 1丁", "【副菜】醤油 適量"]);
    expect(display.warnings).toContain("副菜の元レシピの人数が不明のため、副菜の分量は元のまま表示しています。");
  });

  it("主菜と同じレシピに含まれる副菜は同じ基準人数で換算する", () => {
    const display = buildDinnerDisplay({ servingsBase: 4, hasSeparateSide: false,
      seasonings: ["【主菜】肉 400g", "【副菜】豆腐 1丁"], evening: [], sideSteps: [],
    }, 2);
    expect(display.ingredients).toEqual(["【主菜】肉 200g", "【副菜】豆腐 0.5丁"]);
  });

  it("cc・mL・各の分量を換算し、切り方や濃縮倍率は変えない", () => {
    expect(scaleRecipeIngredient("水100cc・牛乳100mL・しょうゆ 大さじ各1・塩 少々", 2, 1)).toBe("水200cc・牛乳200mL・しょうゆ 大さじ各2・塩 少々");
    expect(scaleRecipeIngredient("大根 8cm（厚さ1cmに切る）・肉 100g（2cm角）・だし 50ml（2倍濃縮）", 2, 4)).toBe("大根 4cm（厚さ1cmに切る）・肉 50g（2cm角）・だし 25ml（2倍濃縮）");
    expect(scaleRecipeIngredient("塩 小さじ1/0", 2, 4)).toBe("塩 小さじ1/0");
  });

  it("油や蒸し水の深さ、切る長さを材料欄でも全量の注記でも保持する", () => {
    const seasonings = ["揚げ油 適量（底から3cm）", "蒸し水 適量（深さ1cm）", "にんじん 1本（5cm長さ）", "大根 8cm"];
    const display = buildDinnerDisplay({ servingsBase: 4, seasonings,
      evening: [`用意するもの（全量：${seasonings.join("、")}）を確認する。`],
    }, 2);
    expect(display.ingredients).toEqual(["揚げ油 適量（底から3cm）", "蒸し水 適量（深さ1cm）", "にんじん 0.5本（5cm長さ）", "大根 4cm"]);
    expect(display.evening[0]).toContain("揚げ油 適量（底から3cm）、蒸し水 適量（深さ1cm）、にんじん 0.5本（5cm長さ）、大根 4cm");
  });

  it("1人や1本あたりの補足を保ち、使用する総量だけを換算する", () => {
    const seasonings = ["卵 2個（1人1個）", "にんじん 1本（1本約150g）", "鶏肉 400g（1枚200g）", "油揚げ 1/2枚（10g）"];
    const display = buildDinnerDisplay({ servingsBase: 4, seasonings,
      evening: [`材料（全量：${seasonings.join("、")}）を用意する。`],
    }, 2);
    expect(display.ingredients).toEqual(["卵 1個（1人1個）", "にんじん 0.5本（1本約150g）", "鶏肉 200g（1枚200g）", "油揚げ 1/4枚（5g）"]);
    expect(display.evening[0]).toContain("卵 1個（1人1個）、にんじん 0.5本（1本約150g）、鶏肉 200g（1枚200g）、油揚げ 1/4枚（5g）");
    expect(scaleRecipeIngredient("にんじん 2本、1本あたり約150g", 2, 4)).toBe("にんじん 1本、1本あたり約150g");
    expect(scaleRecipeIngredient("にんじん（1本150g）", 2, 4)).toBe("にんじん（0.5本75g）");
  });

  it("分量の範囲は両端を換算し、全角で保存された数字も同じ量へ換算する", () => {
    const display = buildDinnerDisplay({ servingsBase: 4,
      seasonings: ["水 100〜200ml", "しょうゆ 小さじ1～2", "牛乳 １００cc", "砂糖 大さじ１／２"],
      evening: ["水100〜200mlを加える。", "たれ（全量：しょうゆ 小さじ1～2、砂糖 大さじ１／２）を加える。"],
    }, 2);
    expect(display.ingredients).toEqual(["水 50〜100ml", "しょうゆ 小さじ1/2～1", "牛乳 50cc", "砂糖 大さじ1/4"]);
    expect(display.evening).toEqual(["水50〜100mlを加える。", "たれ（全量：しょうゆ 小さじ1/2～1、砂糖 大さじ1/4）を加える。"]);
    expect(display.warnings).toEqual([]);
    expect(scaleRecipeIngredient("水100-200ml・砂糖大さじ1〜1と1/2", 2, 4)).toBe("水50-100ml・砂糖大さじ1/2〜3/4");
    expect(scaleRecipeIngredient("砂糖 小さじ10〜適量", 2, 4)).toBe("砂糖 小さじ10〜適量");
  });

  it("範囲の一端が不明な分量は片側だけを計算せず、原文と確認案内を表示する", () => {
    const display = buildDinnerDisplay({ servingsBase: 4,
      seasonings: ["砂糖 小さじ10〜適量", "塩 小さじ1〜大さじ1"],
      evening: ["調味料（全量：砂糖 小さじ10〜適量、塩 小さじ1〜大さじ1）を確認する。"],
    }, 2);
    expect(display.ingredients).toEqual(["砂糖 小さじ10〜適量", "塩 小さじ1〜大さじ1"]);
    expect(display.evening[0]).toBe("調味料（全量：砂糖 小さじ10〜適量、塩 小さじ1〜大さじ1）を確認する。");
    expect(display.warnings).toContain("分量の範囲を確認できない材料があります。その行は元の分量を表示しています。");
  });
});
