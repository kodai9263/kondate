import { RecipeSharingForm } from "@/components/features/recipes/RecipeSharingForm";
import type { RecipeSharingState } from "../../../../../../shared/recipeSharing";
import { RecipeSourceLink } from "@/components/features/recipe-sources/RecipeSourceLink";
import { recipeSource, type RecipeSource } from "@/lib/recipes/sources";
import { normalizeRecipeSelection, recipeSelectionDestination } from "@/lib/billing/firstWeek";
import { buttonClass } from "@/components/ui/Button";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { resetRecipeSteps, saveRecipeSteps } from "@/app/app/recipes/[kind]/[identifier]/actions";
import { RecipeCookingGuide } from "@/components/features/recipes/RecipeCookingGuide";
import { ResetRecipeStepsButton } from "@/components/features/recipes/ResetRecipeStepsButton";
import { PendingButton } from "@/components/ui/PendingButton";
import { officialNutritionRecipes } from "@/lib/nutrition/catalog";
import { getSupabaseServer } from "@/lib/supabase/server";

type RecipeStep = { phase: "morning" | "seasoning" | "evening"; position: number; text: string };

export default async function RecipeStepsPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string; identifier: string }>;
  searchParams: Promise<{ saved?: string; reset?: string; error?: string }>;
}) {
  const [{ kind, identifier }, query] = await Promise.all([params, searchParams]);
  if (kind !== "official" && kind !== "community" && kind !== "custom") notFound();

  const supabase = await getSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("household_id").eq("id", user.id).maybeSingle();
  if (!profile?.household_id) redirect("/app/recipes");

  const recipe = kind === "official"
    ? await getOfficialRecipe(identifier, profile.household_id)
    : kind === "community"
      ? await getCommunityRecipe(identifier, profile.household_id)
      : await getCustomRecipe(identifier, profile.household_id);
  if (!recipe) notFound();

  const { data: stepRows } = await supabase
    .from("recipe_steps")
    .select("phase,position,text")
    .eq("recipe_id", recipe.displayRecipeId)
    .order("position", { ascending: true });
  const steps = (stepRows ?? []) as RecipeStep[];
  const sharingResult = kind === "custom" ? await supabase.rpc("household_recipe_sharing", {target_id:recipe.sourceRecipeId}) : null;
  if(sharingResult?.error) throw new Error("公開状態を確認できませんでした。");
  const sharing=sharingResult?.data as RecipeSharingState | null;

  const { data: displayedRecipe } = await supabase.from("recipes").select("meta,servings_base,archived_at").eq("id", recipe.displayRecipeId).maybeSingle();
  const displayMeta = (displayedRecipe?.meta ?? {}) as Record<string, unknown>;
  const { data: savedSource, error: sourceError } = await supabase.from("recipe_sources").select("recipe_id,provider_name,author_name,source_url,video_start_seconds").eq("recipe_id", recipe.sourceRecipeId).maybeSingle();
  if (sourceError) throw new Error("提供元を取得できませんでした。");
  const attribution = recipeSource(recipe.sourceRecipeId, { ...displayMeta, source_url: recipe.sourceUrl ?? displayMeta.source_url }, savedSource as RecipeSource | null);
  const seasoning = stepsForPhase(steps, "seasoning");
  const ingredients = seasoning.length ? seasoning : typeof displayMeta.ingredients_text === "string" ? displayMeta.ingredients_text.split("\n").filter(Boolean) : [];

  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-4 pb-28 pt-5 sm:px-6">
      <Link href="/app/recipes" className="inline-flex min-h-11 items-center gap-2 text-sm text-kondate-muted transition-colors hover:text-kondate-ink"><ArrowLeft size={18} aria-hidden="true" />メニュー一覧</Link>
      <header className="mt-4 border-b border-kondate-line pb-5">
        <div className="flex flex-wrap items-center gap-2"><h1 className="font-mincho text-[26px] font-bold">{recipe.name}</h1>{kind === "community" ? <span className="rounded-sm bg-kondate-accentSoft px-2 py-1 text-xs text-kondate-accent">みんな</span> : null}{recipe.hasCustomization ? <span className="rounded-sm bg-kondate-doneSoft px-2 py-1 text-xs text-kondate-done">アレンジ済み</span> : null}</div>
        <p className="mt-1.5 text-sm text-kondate-muted">材料をそろえて、作り方を上から順番に進めてください。</p>
        {!displayedRecipe?.archived_at && normalizeRecipeSelection(`${kind}:${identifier}`) ? <div className="mt-4 flex flex-wrap gap-3"><Link href={recipeSelectionDestination(`${kind}:${identifier}`)} className={buttonClass({})}>この料理を献立に入れる</Link><Link href={recipeSelectionDestination(`${kind}:${identifier}`, true)} className={buttonClass({ variant: "secondary" })}>お気に入りに保存</Link></div> : null}
        <div className="mt-3"><RecipeSourceLink source={attribution} /></div>
      </header>

      {query.saved ? <p role="status" className="mt-5 rounded border border-kondate-done/30 bg-kondate-doneSoft p-3 text-sm">工程を保存し、今日以降の献立へ反映しました。</p> : null}
      {query.reset ? <p role="status" className="mt-5 rounded border border-kondate-done/30 bg-kondate-doneSoft p-3 text-sm">公式の工程に戻しました。</p> : null}
      {query.error ? <p role="alert" className="mt-5 rounded border border-kondate-alert/30 bg-kondate-alertSoft p-3 text-sm text-kondate-alert">工程を保存できませんでした。入力内容を確認して、もう一度お試しください。</p> : null}

      <RecipeCookingGuide
        key={recipe.displayRecipeId}
        ingredients={ingredients}
        morning={stepsForPhase(steps, "morning")}
        steps={stepsForPhase(steps, "evening")}
        baseServings={Number(displayedRecipe?.servings_base) || 4}
        totalMinutes={!recipe.hasCustomization && typeof displayMeta.total_minutes === "number" ? displayMeta.total_minutes : undefined}
        notes={Array.isArray(displayMeta.recipe_notes) ? displayMeta.recipe_notes.filter((note): note is string => typeof note === "string") : []}
        scalable={displayMeta.recipe_detail_version === 2 && !recipe.hasCustomization && kind !== "custom"}
      />
      {sharing && <RecipeSharingForm recipeId={recipe.sourceRecipeId} sharing={sharing}/>}
      {displayedRecipe?.archived_at ? <p className="mt-8">公開を終了した料理です。保存済みの献立の内容を表示しています。</p> : <details className="mt-8 border-t border-kondate-line pt-5" open={Boolean(query.error)}>
        <summary className="cursor-pointer text-sm font-semibold">わが家の作り方にアレンジする</summary>
        <p className="mt-3 text-sm leading-7 text-kondate-muted">1行が1つの工程です。行の順番を変えると、今日の手順にも同じ順番で表示されます。材料の分量はそのままなので、工程だけで材料や分量を変えないでください。</p>
      <form action={saveRecipeSteps} className="mt-6 space-y-6">
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="identifier" value={identifier} />
        <input type="hidden" name="recipeId" value={recipe.sourceRecipeId} />
        <StepField label="朝の仕込み" name="morningSteps" steps={stepsForPhase(steps, "morning")} optional />
        <StepField label="夜の手順" name="eveningSteps" steps={stepsForPhase(steps, "evening")} />
        <PendingButton>工程を保存</PendingButton>
      </form>
      </details>}

      {kind !== "custom" && recipe.hasCustomization ? <form action={resetRecipeSteps} className="mt-8 border-t border-kondate-line pt-6">
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="identifier" value={identifier} />
        <input type="hidden" name="recipeId" value={recipe.sourceRecipeId} />
        <ResetRecipeStepsButton />
      </form> : null}
    </main>
  );

  async function getOfficialRecipe(recipeKey: string, householdId: string) {
    const catalogRecipe = officialNutritionRecipes.find((item) => item.id === recipeKey);
    if (!catalogRecipe) return null;

    let { data: source } = await supabase.from("recipes").select("id,name").is("household_id", null).contains("meta", { nutrition_catalog_id: recipeKey }).maybeSingle();
    if (!source) {
      const fallback = await supabase.from("recipes").select("id,name").is("household_id", null).eq("name", catalogRecipe.name).maybeSingle();
      source = fallback.data;
    }
    if (!source) return null;

    const { data: householdRecipes } = await supabase.from("recipes").select("id,meta").eq("household_id", householdId).is("archived_at", null);
    const customization = (householdRecipes ?? []).find((row) => isCustomizationOf(row.meta, source.id));
    return {
      name: catalogRecipe.name,
      sourceRecipeId: source.id,
      displayRecipeId: customization?.id ?? source.id,
      hasCustomization: Boolean(customization),
      sourceUrl: null,
    };
  }

  async function getCommunityRecipe(recipeId: string, householdId: string) {
    const { data: source } = await supabase
      .from("recipes")
      .select("id,name,meta")
      .eq("id", recipeId)
      .is("household_id", null)
      .contains("meta", { visibility: "community" })
      .maybeSingle();
    if (!source) return null;

    const { data: householdRecipes } = await supabase.from("recipes").select("id,meta").eq("household_id", householdId).is("archived_at", null);
    const customization = (householdRecipes ?? []).find((row) => isCustomizationOf(row.meta, source.id));
    return {
      name: source.name,
      sourceRecipeId: source.id,
      displayRecipeId: customization?.id ?? source.id,
      hasCustomization: Boolean(customization),
      sourceUrl: getMetaString(source.meta, "source_url"),
    };
  }

  async function getCustomRecipe(recipeId: string, householdId: string) {
    const { data } = await supabase.from("recipes").select("id,name,meta").eq("id", recipeId).eq("household_id", householdId).is("archived_at", null).maybeSingle();
    if (!data || isStepCustomization(data.meta)) return null;
    return { name: data.name, sourceRecipeId: data.id, displayRecipeId: data.id, hasCustomization: false, sourceUrl: getMetaString(data.meta, "source_url") };
  }
}

function StepField({ label, name, steps, optional = false }: { label: string; name: string; steps: string[]; optional?: boolean }) {
  return <label className="block text-sm font-semibold">{label} {optional ? <span className="text-xs font-normal text-kondate-faint">（任意）</span> : <span className="text-xs font-normal text-kondate-faint">（必須）</span>}<textarea name={name} required={!optional} rows={Math.max(5, Math.min(10, steps.length + 2))} defaultValue={steps.join("\n")} className="mt-2 w-full rounded border border-kondate-line bg-white p-3 text-base font-normal leading-7 outline-none focus:border-kondate-ink" /><span className="mt-1 block text-xs font-normal leading-6 text-kondate-faint">追加・削除・書き換え・並べ替えができます。</span></label>;
}

function stepsForPhase(steps: RecipeStep[], phase: RecipeStep["phase"]) {
  return steps.filter((step) => step.phase === phase).sort((a, b) => a.position - b.position).map((step) => step.text);
}

function isStepCustomization(meta: unknown) {
  return Boolean(meta && typeof meta === "object" && (meta as Record<string, unknown>).step_customization === true);
}

function isCustomizationOf(meta: unknown, sourceRecipeId: string) {
  if (!isStepCustomization(meta)) return false;
  return (meta as Record<string, unknown>).source_recipe_id === sourceRecipeId;
}

function getMetaString(meta: unknown, key: string) {
  if (!meta || typeof meta !== "object") return null;
  const value = (meta as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}
