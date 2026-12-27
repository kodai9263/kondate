import { ChevronRight, Plus } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";
import { ArchiveRecipeButton } from "@/components/features/recipes/ArchiveRecipeButton";
import { recipeSource, type RecipeSource } from "@/lib/recipes/sources";
import { isRecipePermissionOwner } from "@/lib/recipes/sourcePermissions.server";
import { RecipeSourceLink } from "@/components/features/recipe-sources/RecipeSourceLink";
import { officialNutritionRecipes } from "@/lib/nutrition/catalog";
import { getSupabaseServer } from "@/lib/supabase/server";

export default async function RecipesPage({ searchParams }: { searchParams: Promise<{ created?: string; deleted?: string; error?: string; q?: string }> }) {
  const { created, deleted, error, q = "" } = await searchParams;
  const query = q.normalize("NFKC").trim().toLocaleLowerCase("ja");
  const matchesSearch = (recipe: { name: string }) => recipe.name.normalize("NFKC").toLocaleLowerCase("ja").includes(query);
  const supabase = await getSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("household_id").eq("id", user?.id ?? "").maybeSingle();
  const [customResult, communityResult, { data: subscription }, exclusionResult, officialResult, sourceResult, isOwner, versionsResult] = await Promise.all([
    supabase.from("recipes").select("id,name,cook_minutes,protein_source,meta").not("household_id", "is", null).neq("category", "breakfast").is("archived_at", null).order("created_at", { ascending: false }),
    supabase.from("recipes").select("id,name,cook_minutes,meta").is("household_id", null).is("archived_at", null).contains("meta", { visibility: "community" }).order("created_at", { ascending: false }),
    profile?.household_id ? supabase.from("household_billing_access").select("status,current_period_end").eq("household_id", profile.household_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("household_recipe_exclusions").select("recipe_key"),
    supabase.from("recipes").select("id,name,meta").is("household_id", null).is("archived_at", null),
    supabase.from("recipe_sources").select("recipe_id,provider_name,author_name,source_url,video_start_seconds"),
    user ? isRecipePermissionOwner(supabase, user.id) : Promise.resolve(false),
    supabase.from("recipe_publication_versions").select("public_recipe_id"),
  ]);
  if (customResult.error || communityResult.error || exclusionResult.error || officialResult.error) throw new Error("メニューを取得できませんでした。もう一度お試しください。");
  if (sourceResult.error || versionsResult.error) throw new Error("提供元を取得できませんでした。");
  const { data: customRecipeRows } = customResult;
  const { data: communityRecipeRows } = communityResult;
  const { data: exclusions } = exclusionResult;
  const { data: officialRows } = officialResult;
  const sourceMap = new Map((sourceResult.data as RecipeSource[] ?? []).map(row => [row.recipe_id, row]));
  const sourceFor = (row: { id: string; meta: unknown }) => recipeSource(row.id, row.meta, sourceMap.get(row.id));
  const customRecipes = (customRecipeRows ?? []).filter((recipe) => !isStepCustomization(recipe.meta));
  const matchingCustomRecipes = customRecipes.filter(matchesSearch);
  const customizedOfficialKeys = new Set((customRecipeRows ?? []).flatMap((recipe) => {
    if (!isStepCustomization(recipe.meta)) return [];
    const key = getMetaString(recipe.meta, "nutrition_catalog_id");
    return key ? [key] : [];
  }));
  const customizedSourceIds = new Set((customRecipeRows ?? []).flatMap((recipe) => {
    if (!isStepCustomization(recipe.meta)) return [];
    const sourceId = getMetaString(recipe.meta, "source_recipe_id");
    return sourceId ? [sourceId] : [];
  }));
  void subscription;
  const excludedRecipeKeys = new Set((exclusions ?? []).map((row) => row.recipe_key));
  const visibleCommunityRecipes = (communityRecipeRows ?? []).filter((recipe) => {
    const exclusionKey = getMetaString(recipe.meta, "community_key") ?? `community:${recipe.id}`;
    return !(versionsResult.data ?? []).some(version => version.public_recipe_id === recipe.id) && !excludedRecipeKeys.has(exclusionKey) && matchesSearch(recipe);
  });
  const visibleOfficialRecipes = officialNutritionRecipes.filter((recipe) => (officialRows ?? []).some(row => getMetaString(row.meta, "nutrition_catalog_id") === recipe.id || row.name === recipe.name) && !excludedRecipeKeys.has(recipe.id) && matchesSearch(recipe));
  const visibleRecipeCount = visibleCommunityRecipes.length + visibleOfficialRecipes.length;
  return <main className="mx-auto min-h-dvh w-full max-w-5xl px-4 pb-28 pt-5 sm:px-6"><header className="flex items-end justify-between gap-4 border-b border-kondate-line pb-5"><div><h1 className="font-mincho text-[26px] font-bold">メニュー</h1><p className="mt-1.5 text-sm text-kondate-muted">登録した料理と提供元を確認できます。</p></div><Link href="/app/recipes/new" className={buttonClass({ className: "shrink-0 px-4 text-sm" })}><Plus size={18} aria-hidden="true" />登録</Link></header>
    <Link href="/app/favorites" className="mt-4 inline-flex min-h-11 items-center text-sm underline">お気に入りを見る</Link>
    {isOwner ? <a href="/admin/recipe-sources" className="ml-5 inline-flex min-h-11 items-center text-sm underline">提供元・承諾管理（あなた専用）</a> : null}
    {isOwner ? <a href="/admin/recipe-publications" className="ml-5 inline-flex min-h-11 items-center text-sm underline">自作メニューの公開（あなた専用）</a> : null}
    {created ? <p role="status" className="mt-5 rounded border border-kondate-done/30 bg-kondate-doneSoft p-3 text-sm">{created === "community" ? "メニューに追加しました。" : "新しいメニューを登録しました。"}</p> : null}
    {deleted ? <p role="status" className="mt-5 rounded border border-kondate-done/30 bg-kondate-doneSoft p-3 text-sm">メニューを削除しました。今後の献立候補には入りません。</p> : null}
    {error === "delete" ? <p role="alert" className="mt-5 rounded border border-kondate-alert/30 bg-kondate-alertSoft p-3 text-sm text-kondate-alert">メニューを削除できませんでした。時間をおいて、もう一度お試しください。</p> : null}
    <form method="get" className="mt-5 flex flex-wrap items-end gap-3" role="search">
      <label className="min-w-0 flex-1 text-sm font-semibold">料理名で検索<input type="search" name="q" defaultValue={q} placeholder="例：鮭、カレー" className="mt-2 w-full rounded border border-kondate-line bg-white px-3 py-2 text-base font-normal" /></label>
      <button type="submit" className={buttonClass({ className: "px-4 text-sm" })}>検索</button>
      {query ? <Link href="/app/recipes" className="inline-flex min-h-11 items-center text-sm underline">すべて表示</Link> : null}
    </form>
    {customRecipes.length > 0 ? <section className="mt-8"><div className="flex items-baseline justify-between gap-3"><h2 className="text-sm font-semibold">わが家のメニュー</h2><p className="text-xs tabular-nums text-kondate-faint">{matchingCustomRecipes.length}品</p></div>{matchingCustomRecipes.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{matchingCustomRecipes.map((recipe) => <RecipeCard key={recipe.id} id={recipe.id} name={recipe.name} source={sourceFor(recipe)} kind="custom" />)}</div> : <p className="mt-4 text-sm text-kondate-muted">検索に一致するわが家のメニューはありません。</p>}</section> : <section className="mt-8 border-y border-kondate-line py-10 text-center"><p className="font-mincho text-lg font-bold">わが家のメニューはまだありません</p><p className="mt-2 text-sm text-kondate-muted">よく作る料理の材料や作り方を保存できます。</p></section>}
    <section className="mt-8">
      <div className="flex items-baseline justify-between gap-3"><h2 className="text-sm font-semibold">メニュー</h2><p className="text-xs tabular-nums text-kondate-faint">{visibleRecipeCount}品</p></div>
      {visibleRecipeCount > 0 ? <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visibleCommunityRecipes.map((recipe) => <RecipeCard key={`community:${recipe.id}`} id={recipe.id} name={recipe.name} source={sourceFor(recipe)} kind="community" customized={customizedSourceIds.has(recipe.id)} />)}
        {visibleOfficialRecipes.map((recipe) => <RecipeCard key={`official:${recipe.id}`} recipeKey={recipe.id} name={recipe.name} source={(() => { const row = (officialRows ?? []).find(row => getMetaString(row.meta, "nutrition_catalog_id") === recipe.id || row.name === recipe.name); return row ? sourceFor(row) : undefined; })()} kind="official" customized={customizedOfficialKeys.has(recipe.id)} />)}
      </div> : <p className="mt-4 border-y border-kondate-line py-10 text-center text-sm text-kondate-muted">表示できるメニューはありません。</p>}
    </section>
  </main>;
}

type RecipeCardProps = { name: string; source?: RecipeSource } & (
  | { kind: "custom"; id: string }
  | { kind: "community"; id: string; customized: boolean }
  | { kind: "official"; recipeKey: string; customized: boolean }
);

function RecipeCard(props: RecipeCardProps) {
  const { kind, name } = props;
  const href = (kind === "official" ? `/app/recipes/official/${props.recipeKey}` : kind === "community" ? `/app/recipes/community/${props.id}` : `/app/recipes/custom/${props.id}`) as Route;
  const customized = kind !== "custom" && props.customized;
  return <article className="grid min-h-[72px] grid-cols-[minmax(0,1fr)_auto] items-center rounded border border-kondate-line bg-white transition-colors hover:border-kondate-ink">
    <Link href={href} title={name} className="group flex min-w-0 items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <h3 className="font-mincho break-words text-base font-bold leading-snug">{name}</h3>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          <p className="shrink-0 text-kondate-faint">材料・作り方を見る</p>
          {kind === "custom" ? <span className="shrink-0 text-kondate-accent">わが家</span> : null}
          {customized ? <span className="shrink-0 text-kondate-done">アレンジ済み</span> : null}
        </div>
      </div>
      <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-kondate-faint transition-transform group-hover:translate-x-0.5" />
    </Link>
    <div className="pr-3">{kind === "custom" ? <ArchiveRecipeButton recipeKind="custom" recipeId={props.id} recipeName={name} /> : kind === "community" ? <ArchiveRecipeButton recipeKind="community" recipeId={props.id} recipeName={name} /> : <ArchiveRecipeButton recipeKind="official" recipeKey={props.recipeKey} recipeName={name} />}</div>
    {props.source ? <div className="col-span-2 px-4 pb-3"><RecipeSourceLink source={props.source} /></div> : null}
  </article>;
}

function isStepCustomization(meta: unknown) {
  return Boolean(meta && typeof meta === "object" && (meta as Record<string, unknown>).step_customization === true);
}

function getMetaString(meta: unknown, key: string) {
  if (!meta || typeof meta !== "object") return null;
  const value = (meta as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}
