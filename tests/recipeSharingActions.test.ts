import { beforeEach,describe,it,expect,vi } from "vitest";
const mock=vi.hoisted(()=>({rpc:vi.fn(),user:{id:"user"} as {id:string}|null,revalidate:vi.fn()}));
vi.mock("next/cache",()=>({revalidatePath:mock.revalidate}));
vi.mock("@/lib/supabase/server",()=>({getSupabaseServer:async()=>({rpc:mock.rpc,auth:{getUser:async()=>({data:{user:mock.user}})}})}));
import {changeRecipeSharing} from "@/app/app/recipes/sharing-actions";
const previous={ok:false,message:""};
function form(visibility="community") {const data=new FormData();Object.entries({recipeId:"20000000-0000-4000-8000-000000000071",revision:"a".repeat(32),visibility,publicationVersion:"1",publicationConfirmed:"yes"}).forEach(([k,v])=>data.set(k,v));return data;}
beforeEach(()=>{vi.clearAllMocks();mock.user={id:"user"};mock.rpc.mockResolvedValue({error:null});});
describe("Webの登録済みレシピの公開先変更",()=>{
 it("公開する保存済み内容の版と確認を検証する",async()=>{expect((await changeRecipeSharing(previous,form())).ok).toBe(true);expect(mock.rpc).toHaveBeenCalledWith("publish_recipe_with_rights",{target_id:"20000000-0000-4000-8000-000000000071",expected_revision:"a".repeat(32),expected_version:1,rights_confirmed:true});});
 it("確認なしの公開や未認証の変更を拒否する",async()=>{const input=form();input.delete("publicationConfirmed");expect((await changeRecipeSharing(previous,input)).ok).toBe(false);mock.user=null;expect((await changeRecipeSharing(previous,form())).ok).toBe(false);expect(mock.rpc).not.toHaveBeenCalled();});
 it("わが家だけへ戻す場合は公開停止だけを呼ぶ",async()=>{const input=form("household");input.delete("publicationConfirmed");expect((await changeRecipeSharing(previous,input)).ok).toBe(true);expect(mock.rpc).toHaveBeenCalledWith("withdraw_original_recipe",{target_id:"20000000-0000-4000-8000-000000000071",expected_version:1});});
 it("競合は成功にせず再確認を促す",async()=>{mock.rpc.mockResolvedValue({error:{message:"publication_changed"}});const result=await changeRecipeSharing(previous,form());expect(result.ok).toBe(false);expect(result.message).toContain("もう一度");expect(mock.revalidate).not.toHaveBeenCalled();});
});
