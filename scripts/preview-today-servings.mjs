// 実コンポーネントの表示・保存・翌日切り替えを固定データで確認する。本番DBには接続しない。
import { build } from "esbuild";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const root = process.cwd();
const require = createRequire(import.meta.url);
const out = "/tmp/kondate-today-servings-preview";
mkdirSync(out, { recursive: true });
const helper = await build({ entryPoints: ["shared/dinnerServings.ts"], bundle: true, write: false, format: "esm" });
const { resolveDinnerServingState } = await import(`data:text/javascript;base64,${Buffer.from(helper.outputFiles[0].contents).toString("base64")}`);
const familySize = { adultCount: 2, childCount: 3 };
const overrides = new Map();
let failNext = false;
const dinner = { dinner: "きつねそば", side: "", cookMin: 20, totalMin: 20, prepMin: 0, servingsBase: 1, morning: [], sideSteps: [],
  seasonings: ["蕎麦［乾麺］ 1束（90g）", "油揚げ 1/2枚（10g）", "長ねぎ 5cm（15g）", "【☆油揚げ用調味料】", "水 100cc", "みりん 大さじ1", "砂糖 小さじ1", "しょうゆ 大さじ1/2", "【★つゆ】", "水 300cc", "みりん 大さじ2", "しょうゆ 大さじ2", "和風顆粒だし 小さじ1/4"],
  evening: ["油揚げを斜め半分に切る。小鍋に☆を入れて混ぜ、油揚げを加え、弱火で5分煮る。", "ねぎは小口切りにする。", "別の鍋に★を入れ、中火で熱する。煮立ったら火を止める。", "蕎麦を袋の表示時間どおりにゆでて器に盛り、つゆと油揚げをのせる。"],
};
await build({ entryPoints: ["tests/ui/today-servings-preview.tsx"], outfile: join(out, "app.js"), bundle: true, platform: "browser", format: "esm", jsx: "automatic",
  alias: { "@": join(root, "src"), react: dirname(require.resolve("react/package.json")), "react-dom": dirname(require.resolve("react-dom/package.json")) },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env.VITE_API_BASE_URL": '""' },
  plugins: [{ name: "preview-only", setup(b) {
    b.onResolve({ filter: /app\/(app|feedback)\/actions$/ }, () => ({ path: "actions", namespace: "preview" }));
    b.onResolve({ filter: /lib\/supabase\/client$/ }, () => ({ path: "supabase", namespace: "preview" }));
    b.onResolve({ filter: /^next\/(link|navigation)$/ }, args => ({ path: args.path, namespace: "preview" }));
    b.onLoad({ filter: /.*/, namespace: "preview" }, args => ({ contents: args.path === "actions"
      ? 'export async function saveTodayServings(input){const r=await fetch("/api/mobile/v1/today/servings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});return r.ok?{ok:true,...await r.json()}:{ok:false,error:"人数を保存できませんでした。"}} export async function setTodayTaskChecked(){return {ok:true}} export async function submitMealFeedback(){}'
      : args.path === "supabase" ? "export const getSupabaseBrowser=()=>null;"
      : args.path === "next/navigation" ? 'export const useRouter=()=>({refresh:()=>window.dispatchEvent(new Event("preview-refresh"))});'
      : 'import React from "react";export default function Link({prefetch,...props}){return React.createElement("a",props)}', loader: "js", resolveDir: root }));
  } }],
});
execFileSync(process.execPath, [resolve("node_modules/tailwindcss/lib/cli.js"), "-i", "src/app/globals.css", "-o", join(out, "web.css"), "--content", "./src/**/*.{ts,tsx},./tests/ui/today-servings-preview.tsx", "--minify"], { stdio: "pipe" });
createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1:4342");
  const json = (body, status = 200) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
  if (url.pathname === "/preview/state") {
    const date = url.searchParams.get("date") ?? "2027-01-02";
    return json({ version: 1, fetchedAt: new Date().toISOString(), familySize,
      dinnerServingState: resolveDinnerServingState(familySize, overrides.get(date)), today: { date, dow: "土", breakfast: null, dinner } });
  }
  if (url.pathname === "/preview/fail") { failNext = true; return json({ ok: true }); }
  if (url.pathname === "/api/mobile/v1/today/servings") {
    if (failNext) { failNext = false; return json({ error: "fixture_save_failed" }, 503); }
    let raw = ""; for await (const chunk of req) raw += chunk;
    const input = JSON.parse(raw);
    const state = resolveDinnerServingState(familySize, input.familySize);
    overrides.set(input.date, state.override);
    return json({ state });
  }
  if (url.pathname === "/app.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(readFileSync(join(out, "app.js"))); }
  if (url.pathname === "/app.css") { res.setHeader("Content-Type", "text/css"); return res.end(readFileSync(join(out, "web.css")) + "\n" + readFileSync("mobile/src/style.css")); }
  if (url.pathname !== "/") return json({ error: "not_found" }, 404);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>今日の人数 · ローカル確認</title><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>');
}).listen(4342, "127.0.0.1", () => console.log("http://127.0.0.1:4342"));
