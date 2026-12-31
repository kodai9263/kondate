// 写真取り込みの画面検証用。外部API・本番DBには接続しない。
import { build } from "esbuild";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
const require = createRequire(import.meta.url);
const port = Number(process.env.PORT ?? 4334);
const bundle = await build({
  stdin: { contents: `
import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MenuEditor} from './mobile/src/MenuEditor';
function Preview(){
 const [revision,setRevision]=useState(0);const [saved,setSaved]=useState(null);const [state,setState]=useState({imports:0,urlImports:0,saves:0,lastImageCount:0});
 const [online,setOnline]=useState(true);const [token,setToken]=useState(0);const [account,setAccount]=useState("preview-user-a");
 useEffect(()=>{const timer=setInterval(()=>fetch('/__state').then(r=>r.json()).then(setState),300);return()=>clearInterval(timer);},[]);
 return <main style={{maxWidth:640,margin:'0 auto',padding:16}}>
  <aside style={{padding:12,background:'#edf4f9',marginBottom:16}}><strong>画面検証用（外部通信なし）</strong>
  <label>読み取りの応答<select defaultValue='success' onChange={e=>void fetch('/__mode',{method:'POST',body:e.target.value})}><option value='success'>有料・成功</option><option value='unpaid'>無料体験</option><option value='access-failure'>契約確認エラー</option><option value='failure'>失敗</option><option value='delayed'>遅い応答</option><option value='save-unknown'>保存結果不明</option></select></label>
  <p role='status'>写真読み取り回数：{state.imports}／URL読み取り回数：{state.urlImports}／保存回数：{state.saves}／直近の送信枚数：{state.lastImageCount}</p>
  <label><input type='checkbox' checked={online} onChange={e=>setOnline(e.target.checked)}/>オンライン</label>
  <button type='button' className='secondary-button' onClick={()=>setToken(v=>v+1)}>認証を更新する</button>
  <label>確認用アカウント<select value={account} onChange={e=>setAccount(e.target.value)}><option value='preview-user-a'>利用者A</option><option value='preview-user-b'>利用者B</option></select></label>
  {[1,2,3,4].map(count=><button key={count} type='button' className='secondary-button' onClick={async()=>{const response=await fetch('/fixture.png');const blob=await response.blob();const transfer=new DataTransfer();for(let i=1;i<=count;i++)transfer.items.add(new File([blob],'recipe-'+i+'.png',{type:'image/png'}));const input=document.querySelector('input[type=file]');if(input){input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));}}}>確認用画像を{count}枚追加</button>)}
  <button type='button' className='secondary-button' onClick={()=>{setRevision(v=>v+1);setSaved(null);}}>登録画面を開き直す</button></aside>
  {saved?<><h1>保存した内容</h1><pre aria-label='保存内容' style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(saved,null,2)}</pre></>:<MenuEditor key={revision} id={null} userId={account} accessToken={'preview-token-not-real-'+token} online={online} onClose={()=>setRevision(v=>v+1)} onOpenPlans={()=>setSaved({移動先:"設定の個人・家族プラン"})} onSaved={()=>void fetch('/__state').then(r=>r.json()).then(v=>setSaved(v.saved))}/>}
 </main>;
}
createRoot(document.getElementById('root')).render(<Preview/>);`, loader: "tsx", resolveDir: process.cwd() },
  bundle: true, write: false, format: "esm", jsx: "automatic",
  alias: { react: dirname(require.resolve("react/package.json")), "react-dom": dirname(require.resolve("react-dom/package.json")) },
  define: { "import.meta.env.VITE_API_BASE_URL": '""' },
});
const state = { imports: 0, urlImports: 0, saves: 0, lastImageCount: 0, saved: null, saveRequests: [] };
let mode = "success";
createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const json = (value, status = 200) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(value)); };
  if (url.pathname === "/__state") return json(state);
  if (url.pathname === "/__mode") { let raw=""; for await (const chunk of req) raw+=chunk; mode=raw; return json({mode}); }
  if (url.pathname === "/api/mobile/v1/recipes/photo-import") {
    if(req.method==='GET') return mode==='access-failure' ? json({error:'photo_import_unavailable'},503) : json({version:1,canImport:mode!=='unpaid'});
    if(mode==='unpaid')return json({error:'photo_import_paid_required'},403);
    let raw=""; for await (const chunk of req) raw+=chunk;
    const body=JSON.parse(raw); if(!(body.images??[body.image]).every(image=>image?.startsWith("data:image/jpeg;base64,")))return json({error:"invalid_image"},400);
    state.imports+=1; state.lastImageCount=(body.images??[body.image]).length; const chosenMode=mode;
    await new Promise(resolve=>setTimeout(resolve,chosenMode==='delayed'?5000:800));
    if(chosenMode==='failure')return json({error:"photo_import_failed"},502);
    return json({version:1,draft:{name:"卵とトマトの炒め物",ingredients:"卵 2個\nトマト 1個\n塩 少々",steps:"トマトを切る\n卵を溶く\nフライパンで炒める",servings:2,cookMinutes:null,proteinSource:"egg",warnings:["全体の調理時間を確認して入力してください。"]}});
  }
  if (url.pathname === "/api/mobile/v1/recipes/import") {
    state.urlImports+=1;const chosenMode=mode;
    await new Promise(resolve=>setTimeout(resolve,chosenMode==='delayed'?5000:500));
    if(chosenMode==='failure')return json({message:"URLを読み取れませんでした。"},502);
    return json({version:1,recipe:{name:"肉じゃが",ingredients:"じゃがいも 2個\n牛肉 100g",steps:"じゃがいもを切る。\n肉とじゃがいもを煮る。",sourceServings:2,sourceServingsText:"2人分",cookMinutes:25,proteinSource:"meat",sourceUrl:"https://www.kikkoman.co.jp/homecook/search/recipe/00002478/"}});
  }
  if (url.pathname === "/api/mobile/v1/recipes/editor") {
    let raw="";for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);state.saves+=1;state.saved=body.fields;state.saveRequests.push(body);
    if(mode==='save-unknown')return json({error:"recipe_save_unavailable"},503);
    return json({version:1,id:body.id});
  }
  if(url.pathname==='/fixture.png'){res.setHeader('Content-Type','image/png');return res.end(readFileSync('tests/fixtures/recipe-photo.png'));}
  if(url.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}
  if(url.pathname==='/app.css'){res.setHeader('Content-Type','text/css');return res.end(readFileSync('mobile/src/style.css'));}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>レシピ写真取り込みの検証</title><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>');
}).listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));
