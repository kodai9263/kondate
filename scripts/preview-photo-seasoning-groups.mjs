// 用途別調味料の実画面と編集・保存の確認用。本番DBや外部AIには接続しない。
import { build } from "esbuild";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);
const port = Number(process.env.PORT ?? 4338);
const helper = await build({ entryPoints: ["shared/recipeIngredientGroups.ts"], bundle: true, write: false, format: "esm" });
const { expandRecipeSeasoningReferences } = await import(`data:text/javascript;base64,${Buffer.from(helper.outputFiles[0].contents).toString("base64")}`);
const ingredients = ["蕎麦［乾麺］ 1束（90g）", "油揚げ 1/2枚（10g）", "長ねぎ 5cm（15g）", "【☆：油揚げ用調味料】", "水 100ml", "みりん 大さじ1", "砂糖 小さじ1", "しょうゆ 大さじ1/2", "【★：つゆ】", "水 300ml", "みりん 大さじ2", "しょうゆ 大さじ2", "和風顆粒だし 小さじ1/4"].join("\n");
const originalSteps = ["油揚げはキッチンペーパーで余分な油をふきとり、斜め半分に切る。小さい鍋に☆を入れて混ぜ、油揚げを加えて中火で熱する。煮立ったら裏返し、味がしみるまで弱火で5分ほど煮る。", "ねぎは小口切りにする。", "大きめの鍋にたっぷりの湯をわかし、蕎麦を入れる。全体を湯に浸し、ほぐすように軽く混ぜる。再び煮立ったら弱火にし、袋の表示時間通りにゆでる。水気を切る。", "別の鍋に★を入れ、中火で熱する。煮立ったら火を止める。"].join("\n");
const draft = { name: "きつねそば", ingredients, steps: expandRecipeSeasoningReferences(ingredients, originalSteps).steps, servings: 1, cookMinutes: null, proteinSource: "noodle", warnings: ["全体の調理時間を確認して入力してください。"] };
let fields = { ...draft, side: "", morning: "", cookMinutes: 20, importMethod: "photo" };
let saves = 0;
const photoRequests = [];
const id = "seasoning-preview";
const bundle = await build({
  entryPoints: ["mobile/src/menu-preview.tsx"], bundle: true, write: false, format: "esm", jsx: "automatic",
  alias: { react: dirname(require.resolve("react/package.json")), "react-dom": dirname(require.resolve("react-dom/package.json")) },
  define: { "import.meta.env.VITE_API_BASE_URL": '""' },
});
createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const json = (value, status = 200) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(value)); };
  if (url.pathname === "/__state") return json({ saves, fields, photoRequests });
  if (url.pathname === "/api/mobile/v1/recipes") {
    const item = { id, name: fields.name, minutes: fields.cookMinutes, kind: "custom", customized: false };
    return json(url.searchParams.has("id") ? { version: 1, recipe: { ...item, servings: fields.servings, ingredients: fields.ingredients.split("\n"), morning: fields.morning ? fields.morning.split("\n") : [], steps: fields.steps.split("\n"), notes: [], sourceUrl: null } } : { version: 1, items: [item] });
  }
  if (url.pathname === "/api/mobile/v1/recipes/editor") {
    if (req.method === "GET") return json({ version: 1, fields, revision: String(saves), sharing: { visibility: "household", publicationVersion: null } });
    let raw = ""; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); fields = body.fields; saves += 1;
    return json({ version: 1, id: body.id });
  }
  if (url.pathname === "/api/mobile/v1/recipes/photo-import") {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const { images } = JSON.parse(raw);
    photoRequests.push({ count: images.length, bodyBytes: Buffer.byteLength(raw), imageBytes: images.reduce((sum, image) => sum + Buffer.from(image.split(",")[1], "base64").length, 0) });
    return json({ version: 1, draft });
  }
  if (url.pathname === "/app.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(bundle.outputFiles[0].contents); }
  if (url.pathname === "/app.css") { res.setHeader("Content-Type", "text/css"); return res.end(readFileSync("mobile/src/style.css")); }
  if (url.pathname !== "/") return json({ error: "not_found" }, 404);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>調味料を分ける表示の実装確認</title><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>');
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
