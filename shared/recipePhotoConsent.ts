const consentKeyPrefix = "kondate:recipe-photo-consent:v1:";
const consentValue = "openai-image-reading";
const consentMessage = "レシピを読み取るため、選んだ画像をOpenAIへ送信します。画像自体はメニューに保存しません。\n\n今後、この端末で写真を読み取る際もOpenAIへ送信します。同意しますか？";

// 送信先や利用目的を変える際はキーの版を更新し、あらためて同意を求める。
export function requestRecipePhotoConsent(userId: string | null): boolean {
  if (!userId || typeof window === "undefined") return false;
  const key = `${consentKeyPrefix}${userId}`;
  try {
    if (window.localStorage.getItem(key) === consentValue) return true;
  } catch {
    // 端末の保存領域を使えない場合も、送信前の確認は省略しない。
  }
  if (!window.confirm(consentMessage)) return false;
  try {
    window.localStorage.setItem(key, consentValue);
  } catch {
    // 今回の明示同意で読み取りを許可し、保存できなければ次回も確認する。
  }
  return true;
}
