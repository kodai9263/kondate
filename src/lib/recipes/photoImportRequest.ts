import { extractRecipeFromPhoto, PhotoImportError, validateRecipePhotoImage } from "@/lib/recipes/photoImport";
import { assertRecipePhotoImportEnabled, reserveRecipePhotoImport } from "@/lib/recipes/photoImportQuota";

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
    || Object.keys(body).length !== 1 || !("image" in body)) {
    throw new PhotoImportError("invalid_image", 400);
  }
  const image = validateRecipePhotoImage(body.image);
  assertRecipePhotoImportEnabled();
  await reserveRecipePhotoImport(authenticatedUserId);
  // 予約待ちの間に有効期限を過ぎた場合も、外部APIへの送信を止める。
  assertRecipePhotoImportEnabled();
  // 上流側で料金が発生したか不明な失敗でも、予約済み回数を戻さない。
  const draft = await extractRecipeFromPhoto(image);
  return { version: 1, draft };
}

export function recipePhotoFailure(error: unknown, headers: HeadersInit) {
  if (error instanceof PhotoImportError) {
    return Response.json({ error: error.code }, { status: error.status, headers });
  }
  return Response.json({ error: "photo_import_failed" }, { status: 502, headers });
}
