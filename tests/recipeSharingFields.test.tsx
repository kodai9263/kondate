import { describe,it,expect } from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {RecipeSharingFields} from "../shared/RecipeSharingFields";
import {recipeSharingFromForm} from "../shared/recipeSharing";

describe("公開先の選択画面",()=>{
 it("新規登録ではわが家だけを選択し、公開確認を自動で入れない",()=>{
  const html=renderToStaticMarkup(<RecipeSharingFields/>);
  expect(html).toMatch(/type="radio"[^>]*name="visibility"[^>]*checked=""[^>]*value="household"/);
  expect(html).not.toContain('name="publicationConfirmed"');
 });
 it("公開中の状態と公開内容、停止後の扱いを表示し、確認は未選択にする",()=>{
  const html=renderToStaticMarkup(<RecipeSharingFields state={{visibility:"community",version:2,canPublish:true}}/>);
  expect(html).toContain("現在：みんなに公開中");
  expect(html).toContain('name="publicationVersion" value="2"');
  expect(html).toMatch(/type="checkbox"(?=[^>]*required="")(?=[^>]*name="publicationConfirmed")/);
  expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
  expect(html).toContain("保存済みの献立");
 });
 it("公開対象外・保留中の場合は公開の選択を無効にする",()=>{
  const html=renderToStaticMarkup(<RecipeSharingFields blocked/>);
  expect(html).toMatch(/value="community"/);
  expect(html).toContain('disabled=""');
  expect(html).not.toContain('name="publicationConfirmed"');
 });
 it("選択した公開先・版・確認を送信する",()=>{
  const form=new FormData();form.set("visibility","community");form.set("publicationVersion","3");form.set("publicationConfirmed","yes");
  expect(recipeSharingFromForm(form)).toEqual({visibility:"community",version:3,confirmed:true,rightsConfirmed:true});
 });
});


it("写真・URLの取り込みにも、未選択の権利確認を表示する",()=>{
 const html=renderToStaticMarkup(<RecipeSharingFields state={{visibility:"community",version:0,canPublish:true}}/>);
 expect(html).toContain("写真・URLから取り込んだ場合も");
 expect(html).toContain("一般公開する権利・許可があるレシピ");
 expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
 expect(html).not.toContain('disabled=""');
});
