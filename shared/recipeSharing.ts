export type RecipeVisibility = "household" | "community";
export type RecipeSharing = { visibility: RecipeVisibility; version: number; confirmed: boolean; rightsConfirmed?: boolean };
export type RecipeSharingState = { visibility: RecipeVisibility; version: number; canPublish: boolean; reason?: string | null; revision?: string | null };

export function recipeSharingFromForm(form: FormData): RecipeSharing {
  return { visibility: form.get("visibility") as RecipeVisibility, version: Number(form.get("publicationVersion")), confirmed: form.get("publicationConfirmed") === "yes", rightsConfirmed: form.get("publicationConfirmed") === "yes" };
}

export function sharingUnavailableMessage(reason?: string | null) {
  if (reason === "publication_forbidden") return "公開には通常のアカウントでログインしてください。";
  if (reason === "publication_incomplete") return "料理名・人数・時間・材料・作り方を保存してから公開してください。";
  if (reason === "publication_held") return "この公開メニューは確認のため保留中です。";
  return "アレンジ専用・確認待ちなど、現在公開できない料理です。";
}
