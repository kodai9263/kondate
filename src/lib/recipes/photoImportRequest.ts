import { extractRecipeFromPhoto, PhotoImportError, validateRecipePhotoImage, validateRecipePhotoImages } from "@/lib/recipes/photoImport";
import { assertRecipePhotoImportEnabled, reserveRecipePhotoImport, finishRecipePhotoImport } from "@/lib/recipes/photoImportQuota";

const maxRequestBytes = 3 * 1024 * 1024;

async function readPhotoImportBody(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new PhotoImportError("invalid_image", 400);
  }
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxRequestBytes) {
    throw new PhotoImportError("image_too_large", 413);
  }
  if (!request.body) throw new PhotoImportError("invalid_image", 400);

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      // Content-Lengthが欠ける・偽装される場合も、受信途中で上限を適用する。
      if (bytes > maxRequestBytes) {
        void reader.cancel().catch(() => undefined);
        throw new PhotoImportError("image_too_large", 413);
      }
      body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();
    return JSON.parse(body);
  } catch (error) {
    if (error instanceof PhotoImportError) throw error;
    throw new PhotoImportError("invalid_image", 400);
  } finally {
    reader.releaseLock();
  }
}

export async function createRecipePhotoDraft(request: Request, authenticatedUserId: string) {
  const body = await readPhotoImportBody(request);
  if (typeof body !== "object" || body === null || Array.isArray(body)
    || Object.keys(body).length !== 1 || (!("image" in body) && !("images" in body))) {
    throw new PhotoImportError("invalid_image", 400);
  }
  // 配信済みの旧アプリが送る単一画像も引き続き受け付ける。
  const image = "images" in body ? validateRecipePhotoImages(body.images) : validateRecipePhotoImage(body.image);
  assertRecipePhotoImportEnabled();
  const reservation = await reserveRecipePhotoImport(authenticatedUserId);
  try {
    // 予約待ちの間の期限切れ・切断も、利用者の回数を消費しない。
    assertRecipePhotoImportEnabled();
    if (request.signal.aborted) throw new PhotoImportError("photo_import_failed", 502);
    const draft = await extractRecipeFromPhoto(image, request.signal);
    if (request.signal.aborted) throw new PhotoImportError("photo_import_failed", 502);
    await finishRecipePhotoImport(authenticatedUserId, reservation.reservationId, true);
    const { tier, limit, remaining } = reservation;
    return { version: 1, draft, usage: { tier, limit, remaining } };
  } catch (error) {
    try {
      await finishRecipePhotoImport(authenticatedUserId, reservation.reservationId, false);
    } catch {
      // DB障害やプロセス中断時の予約も2分後には利用枠から外れる。
      console.error("recipe_photo_import_quota_release_failed");
    }
    throw error;
  }
}

export function recipePhotoFailure(error: unknown, headers: HeadersInit) {
  if (error instanceof PhotoImportError) {
    return Response.json({ error: error.code }, { status: error.status, headers });
  }
  return Response.json({ error: "photo_import_failed" }, { status: 502, headers });
}
