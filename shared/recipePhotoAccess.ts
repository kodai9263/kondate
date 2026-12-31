export async function loadRecipePhotoAccess(endpoint: string, signal: AbortSignal, accessToken?: string): Promise<boolean> {
  const response = await fetch(endpoint, { method: "GET", cache: "no-store", signal,
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined });
  if (response.status === 401) throw new Error("ログインし直してから写真取り込みをご利用ください。");
  if (!response.ok) throw new Error("写真取り込みの利用条件を確認できませんでした。通信を確認して再度お試しください。");
  const data = await response.json();
  if (data?.version !== 1 || typeof data.canImport !== "boolean") throw new Error("写真取り込みの利用条件を確認できませんでした。");
  return data.canImport;
}
