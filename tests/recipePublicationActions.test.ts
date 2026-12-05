import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ owner: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/recipes/sourcePermissions.server", () => ({ requireRecipePermissionOwner: mocks.owner }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { changePublication } from "@/app/admin/recipe-publications/actions";
const id = "20000000-0000-4000-8000-000000000091";
function form(values: Record<string,string> = {}) {
  const result = new FormData();
  Object.entries({ recipeId: id, version: "0", operation: "publish", revision: "a".repeat(32), confirmed: "yes", ...values }).forEach(([key,value]) => result.set(key,value));
  return result;
}
beforeEach(() => { vi.clearAllMocks(); mocks.owner.mockResolvedValue({ supabase: { rpc: mocks.rpc } }); mocks.rpc.mockResolvedValue({ error: null }); });
describe("自作料理の公開アクション", () => {
  it("管理者確認に失敗したらRPCへ到達しない", async () => {
    mocks.owner.mockRejectedValueOnce(new Error("not found"));
    await expect(changePublication({ ok: false, message: "" }, form())).rejects.toThrow("not found");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("自作確認がない公開は拒否する", async () => {
    const data = form(); data.delete("confirmed");
    expect((await changePublication({ ok: false, message: "" }, data)).ok).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("確認した料理と版だけを公開RPCへ送り、一覧を更新する", async () => {
    expect((await changePublication({ ok: false, message: "" }, form())).ok).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith("publish_original_recipe", { target_id: id, expected_revision: "a".repeat(32), expected_version: 0, original_confirmed: true });
    expect(mocks.revalidate).toHaveBeenCalledWith("/menus", "layout");
  });
  it("公開取消にも版を渡し、原本の削除を行わない", async () => {
    expect((await changePublication({ ok: false, message: "" }, form({ operation: "withdraw", version: "3" }))).ok).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith("withdraw_original_recipe", { target_id: id, expected_version: 3 });
  });
  it("競合は再確認を案内し、生のDBエラーは出さない", async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { message: "publication_changed secret" } });
    const result = await changePublication({ ok: false, message: "" }, form());
    expect(result.ok).toBe(false); expect(result.message).toContain("もう一度内容を確認");
    expect(result.message).not.toContain("secret"); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
