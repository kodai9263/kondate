import { maxRecipePhotoCount, maxRecipePhotoUploadBytes, type RecipePhotoDraft } from "./recipePhoto";

export const recipePhotoAccept = "image/jpeg,image/png,image/webp,image/heic,image/heif";
const maxOriginalBytes = 12 * 1024 * 1024;
const supportedTypes = new Set(recipePhotoAccept.split(","));

export function validateRecipePhotoFile(file: Pick<File, "size" | "type" | "name">) {
  if (!file.size) throw new Error("画像が空です。別の写真を選んでください。");
  if (file.size > maxOriginalBytes) throw new Error("12MB以下の写真を選んでください。スクリーンショットでも取り込めます。");
  if (!supportedTypes.has(file.type.toLowerCase()) && !(file.type === "" && /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name))) {
    throw new Error("JPEG・PNG・WebP・HEICの写真を選んでください。");
  }
}

export function recipePhotoDimensions(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) throw new Error("画像の大きさを確認できませんでした。");
  const scale = Math.min(1, 1600 / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function checkAbort(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("取り込みを中止しました。", "AbortError");
}

async function decodePhoto(file: File, signal: AbortSignal): Promise<HTMLImageElement> {
  checkAbort(signal);
  const url = URL.createObjectURL(file);
  const photo = new Image();
  try {
    return await new Promise((resolve, reject) => {
      const cleanup = () => { photo.onload = null; photo.onerror = null; signal.removeEventListener("abort", abort); };
      const abort = () => { cleanup(); photo.src = ""; reject(new DOMException("取り込みを中止しました。", "AbortError")); };
      photo.onload = () => { cleanup(); resolve(photo); };
      photo.onerror = () => { cleanup(); reject(new Error("この画像を開けませんでした。写真のスクリーンショット、またはJPEG・PNGでお試しください。")); };
      signal.addEventListener("abort", abort, { once: true });
      photo.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 画像の向きはブラウザで解釈し、撮影情報を含まない縮小画像だけを送る。
export async function prepareRecipePhoto(file: File, signal: AbortSignal, maxUploadBytes = maxRecipePhotoUploadBytes): Promise<string> {
  validateRecipePhotoFile(file);
  const photo = await decodePhoto(file, signal);
  checkAbort(signal);
  const size = recipePhotoDimensions(photo.naturalWidth, photo.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("画像を準備できませんでした。別の写真でお試しください。");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(photo, 0, 0, size.width, size.height);
    // 文字中心のスクショは、PNGの方が小さく鮮明な場合がある。
    checkAbort(signal);
    const png = canvas.toDataURL("image/png");
    const pngBytes = png.startsWith("data:image/png;base64,") ? recipePhotoBytes(png) : Infinity;
    for (const quality of [0.88, 0.75, 0.6]) {
      checkAbort(signal);
      const result = canvas.toDataURL("image/jpeg", quality);
      checkAbort(signal);
      const jpegBytes = result.startsWith("data:image/jpeg;base64,") ? recipePhotoBytes(result) : Infinity;
      if (pngBytes <= maxUploadBytes && pngBytes <= jpegBytes) return png;
      if (jpegBytes <= maxUploadBytes) return result;
    }
    throw new Error("画像を小さくできませんでした。レシピの部分だけ切り取った写真でお試しください。");
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function recipePhotoBytes(image: string): number {
  return Math.ceil(image.slice(image.indexOf(",") + 1).length * 3 / 4);
}

// 合計2MBに収め、Base64化した本文も既存の3MB上限以内に保つ。
export async function prepareRecipePhotos(files: File[], signal: AbortSignal): Promise<string[]> {
  if (files.length < 1 || files.length > maxRecipePhotoCount) throw new Error(`写真は1〜${maxRecipePhotoCount}枚選んでください。`);
  files.forEach(validateRecipePhotoFile);
  const images: string[] = [];
  for (const file of files) {
    checkAbort(signal);
    images.push(await prepareRecipePhoto(file, signal));
  }
  const sizes = images.map(recipePhotoBytes);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= maxRecipePhotoUploadBytes) return images;

  // 一律に10等分せず、実際の画像容量に応じて配分する。元画像から再圧縮し、劣化を重ねない。
  for (let index = 0; index < files.length; index += 1) {
    checkAbort(signal);
    const budget = Math.floor(maxRecipePhotoUploadBytes * sizes[index] / total);
    images[index] = await prepareRecipePhoto(files[index], signal, budget);
  }
  return images;
}

export function parseRecipePhotoResponse(value: unknown): RecipePhotoDraft {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1 || !("draft" in value)) throw new Error("読み取り結果を確認できませんでした。もう一度お試しください。");
  const draft = value.draft as RecipePhotoDraft | null;
  const text = (value: unknown, maximum: number) => typeof value === "string" && value.length <= maximum;
  const number = (value: unknown, maximum: number) => value === null || (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= maximum);
  if (!draft || !text(draft.name, 80) || !text(draft.ingredients, 4000) || !text(draft.steps, 4000)
    || !number(draft.servings, 20) || !number(draft.cookMinutes, 240)
    || !(draft.proteinSource === null || ["fish", "meat", "soy", "egg", "noodle"].includes(draft.proteinSource))
    || !Array.isArray(draft.warnings) || draft.warnings.length > 20 || !draft.warnings.every(warning => text(warning, 500))) {
    throw new Error("読み取り結果を確認できませんでした。もう一度お試しください。");
  }
  return draft;
}

export function recipePhotoWarnings(draft: RecipePhotoDraft): string[] {
  const warnings = [...new Set(draft.warnings)];
  if (draft.servings === null && !warnings.some(warning => /何人分|人数|人前/.test(warning))) warnings.push("何人分かを確認して入力してください。");
  if (draft.cookMinutes === null && !warnings.some(warning => /時間/.test(warning))) warnings.push("全体の調理時間を確認して入力してください。");
  if (draft.proteinSource === null && !warnings.some(warning => /たんぱく|タンパク|蛋白/.test(warning))) warnings.push("主なたんぱく源を選んでください。");
  return warnings;
}

const errorMessages: Record<string, string> = {
  unauthenticated: "ログインし直してから読み取ってください。入力した内容は残っています。",
  family_access_required: "このアカウントでは写真を読み取れません。家族の設定を確認してください。",
  invalid_image: "画像を読み取れませんでした。JPEG・PNGの写真やスクリーンショットでお試しください。",
  image_too_large: "画像が大きすぎます。レシピの部分だけ切り取ってお試しください。",
  photo_import_paid_required: "写真取り込みは有料の個人・家族プランで利用できます。無料体験には含まれません。",
  photo_import_free_limit: "写真取り込みは有料の個人・家族プランで利用できます。",
  photo_import_monthly_limit: "家族全体の今月の写真取り込み30回に達しました。日本時間の翌月1日に回数がリセットされます。読み取り中の分も含みます。",
  photo_import_service_limit: "本日の写真取り込みの受付上限に達しました。日本時間の翌日以降にお試しください。利用回数は消費していません。",
  photo_import_limit: "写真取り込みの利用上限に達しました。入力欄から手入力で登録できます。",
  photo_import_unavailable: "写真取り込みは現在利用できません。入力欄から手入力で登録できます。",
  photo_import_failed: "写真を読み取れませんでした。文字がはっきり写った写真でお試しください。",
  recipe_not_found: "レシピの文字を見つけられませんでした。材料や作り方が写った写真を選んでください。",
  photo_import_timeout: "読み取りに時間がかかっています。しばらくしてからもう一度お試しください。",
};

export async function readRecipePhoto(endpoint: string, image: string | string[], signal: AbortSignal, accessToken?: string): Promise<RecipePhotoDraft> {
  checkAbort(signal);
  const response = await fetch(endpoint, {
    method: "POST", signal, credentials: accessToken ? "omit" : "same-origin",
    headers: { "Content-Type": "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(Array.isArray(image) ? { images: image } : { image }),
  });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = value && typeof value === "object" && "error" in value && typeof value.error === "string" ? value.error : "";
    throw new Error(errorMessages[code] ?? "写真を読み取れませんでした。通信を確認してお試しください。");
  }
  return parseRecipePhotoResponse(value);
}

// 読み取り対象の欄だけを更新し、副菜や朝の仕込みなどの入力は維持する。
export function applyRecipePhotoDraft(form: HTMLFormElement, draft: RecipePhotoDraft) {
  for (const name of ["name", "ingredients", "steps", "servings", "cookMinutes", "proteinSource"] as const) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) field.value = draft[name] === null ? "" : String(draft[name]);
  }
  form.dataset.dirty = "true";
}
