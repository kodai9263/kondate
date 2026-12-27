import Link from "next/link";
import { z } from "zod";
import { requireRecipePermissionOwner } from "@/lib/recipes/sourcePermissions.server";
import { publicationError, publicationPreviewSchema } from "@/lib/recipes/publications";
import { PublicationForm } from "./PublicationForm";

export const dynamic = "force-dynamic";

export default async function RecipePublicationsPage({ searchParams }: { searchParams: Promise<{ recipe?: string }> }) {
  const { supabase, householdId } = await requireRecipePermissionOwner();
  const { recipe: selected } = await searchParams;
  const [recipesResult, publicationsResult] = await Promise.all([
    householdId ? supabase.from("recipes").select("id,name,meta").eq("household_id", householdId).neq("category", "breakfast").is("archived_at", null).order("name") : Promise.resolve({ data: [], error: null }),
    supabase.from("recipe_publications").select("source_recipe_id,public_recipe_id,state,version"),
  ]);
  if (recipesResult.error || publicationsResult.error) throw new Error("公開管理を読み込めませんでした。もう一度お試しください。");
  const recipes = (recipesResult.data ?? []).filter(row => row.meta?.step_customization !== true);
  const publications = publicationsResult.data ?? [];
  const publication = publications.find(row => row.source_recipe_id === selected);
  const result = selected && z.uuid().safeParse(selected).success
    ? await supabase.rpc("recipe_publication_preview", { target_id: selected }) : null;
  const parsed = result?.data ? publicationPreviewSchema.safeParse(result.data) : null;
  const preview = parsed?.success ? parsed.data : null;
  return <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
    <Link href="/app/recipes" className="inline-flex min-h-11 items-center underline">メニューに戻る</Link>
    <p className="mt-4 text-sm text-kondate-muted">あなた専用</p>
    <h1 className="mt-2 font-mincho text-2xl font-bold">自作メニューの公開</h1>
    <p className="mt-3 leading-7">家族用の料理から1品ずつ選び、内容を確認して公開できます。公開するのは料理名・副菜・人数・時間・材料・作り方です。画像や家族用のメモは公開しません。</p>
    <p className="mt-2 text-sm leading-7 text-kondate-muted">家族用を編集しても公開内容は変わりません。再度ここで確認して更新してください。URLからの取り込みや他人のレシピの転載は対象外です。</p>
    <div className="mt-6 grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <section aria-label="家族用から選ぶ"><h2 className="font-bold">家族用から選ぶ</h2><ul className="mt-3 space-y-2">{recipes.map(row => <li key={row.id}><Link href={{ pathname: "/admin/recipe-publications", query: { recipe: row.id } }} aria-current={row.id === selected ? "page" : undefined} className="block break-words rounded border border-kondate-line p-3 leading-7 hover:bg-white">{row.name}<span className="block text-xs text-kondate-muted">{publications.find(p => p.source_recipe_id === row.id)?.state === "published" ? "公開中" : "未公開"}</span></Link></li>)}</ul>{!recipes.length && <p className="mt-3">公開を確認できる家族用の料理がありません。</p>}</section>
      <section aria-label="公開内容の確認" className="min-w-0 rounded border border-kondate-line bg-white p-4">
        {preview && selected ? <><h2 className="font-mincho text-xl font-bold">{preview.content.name}</h2><p className="mt-2 text-sm">{preview.content.servings}人分・約{preview.content.minutes}分</p>{preview.content.side && <p className="mt-2 text-sm">副菜・汁物：{preview.content.side}</p>}
          {([['seasoning','材料・調味料'],['morning','下準備'],['evening','作り方']] as const).map(([phase,label]) => {
            const lines = preview.content.steps.filter(step => step.phase === phase);
            return lines.length ? <section className="mt-5" key={phase}><h3 className="font-semibold">{label}</h3><ol className="mt-2 list-inside list-decimal space-y-2 break-words text-sm leading-7">{lines.map(step => <li key={step.position}>{step.text}</li>)}</ol></section> : null;
          })}
          <PublicationForm recipeId={selected} version={publication?.version ?? 0} revision={preview.revision} operation="publish" />
        </> : <p className="leading-7">{selected ? publicationError(result?.error?.message ?? "") : "左の料理を選ぶと、公開する内容を確認できます。"}</p>}
        {publication?.state === "published" && selected && <div className="mt-6 border-t border-kondate-line pt-4"><a href={`/menus/community/${publication.public_recipe_id}`} target="_blank" rel="noopener noreferrer" className="underline">現在の公開内容を見る</a><PublicationForm recipeId={selected} version={publication.version} operation="withdraw" /></div>}
      </section>
    </div>
    {publications.filter(p => p.state === "published" && !recipes.some(r => r.id === p.source_recipe_id)).map(p => <section className="mt-6 rounded border border-kondate-line p-4" key={p.source_recipe_id}><p>原本が一覧にない公開メニュー</p><a className="underline" href={`/menus/community/${p.public_recipe_id}`}>公開内容を確認</a><PublicationForm recipeId={p.source_recipe_id} version={p.version} operation="withdraw" /></section>)}
  </main>;
}
