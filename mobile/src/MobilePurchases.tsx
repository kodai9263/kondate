import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { deliverPurchase, PurchaseError, FamilyStore, loadPurchaseContext, purchasesAvailable, type StoreProduct, type StoreTransaction } from "./purchases";
import { planName, productPresentation, transactionsForAccount } from "./purchasePresentation";
import type { HouseholdAccess } from "./account";

export function useApplePurchases(accessToken: string | null, userId: string | null, online: boolean, onChanged: () => void) {
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const running = useRef(false);
  const refreshPricesRef = useRef<() => Promise<void>>(async () => {});
  const session = useRef({ accessToken, userId });
  const changed = useRef(onChanged);
  useLayoutEffect(() => { session.current = { accessToken, userId }; changed.current = onChanged; });

  useEffect(() => {
    if (!purchasesAvailable() || !accessToken || !userId || !online) return;
    let cancelled = false;
    const current = () => !cancelled && session.current.userId === userId;
    queueMicrotask(() => { if (current()) { setError(""); setMessage(""); } });
    const sync = async () => {
      if (!current() || running.current) return;
      running.current = true;
      try {
        const [context, result] = await Promise.all([loadPurchaseContext(accessToken), FamilyStore.transactions()]);
        const transactions = transactionsForAccount(result.transactions, context.appAccountToken);
        for (const transaction of transactions) {
          if (!current()) return;
          try { await deliverPurchase(accessToken, transaction, current); }
          catch (cause) {
            if (cause instanceof PurchaseError && ["purchase_owner_mismatch", "purchase_account_deleted"].includes(cause.code)) continue;
            throw cause;
          }
        }
        if (transactions.length && current()) changed.current();
      } catch (cause) {
        if (current()) setError(cause instanceof Error ? cause.message : "購入の確認を再試行してください。");
      } finally { running.current = false; }
    };
    let priceRequest = 0;
    const refreshPrices = async () => {
      const request = ++priceRequest;
      setProducts([]);
      try {
        const value = await FamilyStore.products();
        if (current() && request === priceRequest) setProducts(value.products);
      } catch {
        if (current() && request === priceRequest) setError("購入プランを取得できませんでした。通信を確認して、アプリを開き直してください。");
      }
    };
    refreshPricesRef.current = refreshPrices;
    void refreshPrices();
    const listener = FamilyStore.addListener("transactionUpdated", () => { void sync(); });
    const storefrontListener = FamilyStore.addListener("storefrontUpdated", () => { void refreshPrices(); });
    void sync();
    const visible = () => { if (document.visibilityState === "visible") { void refreshPrices(); void sync(); } };
    document.addEventListener("visibilitychange", visible);
    return () => {
      cancelled = true;
      refreshPricesRef.current = async () => {};
      document.removeEventListener("visibilitychange", visible);
      void listener.then(handle => handle.remove());
      void storefrontListener.then(handle => handle.remove());
    };
  }, [accessToken, userId, online]);

  async function act(productId?: string) {
    if (!accessToken || !userId || !online || running.current) return;
    const owner = userId;
    const current = () => session.current.userId === owner && !!session.current.accessToken;
    running.current = true; setBusy(true); setMessage(""); setError("");
    try {
      const context = await loadPurchaseContext(accessToken);
      if (!current()) return;
      let transactions: StoreTransaction[];
      if (productId) {
        if (context.active) { setMessage(`${planName(context.planId)}を利用中です。プラン変更は契約元の管理画面で行えます。`); changed.current(); return; }
        if (!context.canPurchase || context.trialActive) {
          setMessage(context.trialActive ? "無料体験中です。終了後にプランを選べます。自動課金はありません。" : "このアカウントでは新しい契約を開始できません。家族の契約者に確認してください。");
          changed.current(); return;
        }
        const displayed = products.find(product => product.id === productId);
        if (!displayed || !productPresentation(displayed).purchasable) { setError("最新の価格を確認してから、もう一度お試しください。"); return; }
        const result = await FamilyStore.purchase({ productId, appAccountToken: context.appAccountToken, expectedPrice: displayed.price });
        if (!current()) return;
        if (result.status === "cancelled") { setMessage("購入をキャンセルしました。"); return; }
        if (result.status === "pending") { setMessage("購入の承認待ちです。承認後に自動で確認します。"); return; }
        if (!("transaction" in result)) return;
        transactions = [result.transaction];
      } else { transactions = (await FamilyStore.restore()).transactions; }
      if (!current()) return;
      let active = false;
      for (const transaction of transactions) {
        active = await deliverPurchase(accessToken, transaction, current) || active;
      }
      if (current()) {
        setMessage(active ? "購入したプランを利用できます。" : "現在有効な購入は見つかりませんでした。購入時のApple Accountとアプリのアカウントをご確認ください。");
        changed.current();
      }
    } catch (cause) { if (current()) setError(cause instanceof Error ? cause.message : "購入・復元を完了できませんでした。"); }
    finally {
      if (current()) await refreshPricesRef.current();
      running.current = false; setBusy(false);
    }
  }
  async function manage() {
    try { await FamilyStore.manage(); } catch { setError("契約管理を開けませんでした。iPhoneの設定からサブスクリプションをご確認ください。"); }
  }
  return { products, busy, message, error, act, manage, refreshPrices: () => refreshPricesRef.current() };
}

export function ApplePurchaseCard({ purchase, active, access, anonymous, online }: {
  purchase: ReturnType<typeof useApplePurchases>; active: boolean; access: HouseholdAccess; anonymous: boolean; online: boolean;
}) {
  if (!purchasesAvailable()) return null;
  const disabled = purchase.busy || !online || anonymous;
  const showPurchaseOptions = !active && access.canPurchase && !access.trialActive;
  return <section className="account-card">
    <h2>個人・家族プラン</h2>
    <p>個人プランは自分の献立・買い物をほかの端末と同期できます。家族プランでは家族も招待して共有できます。</p>
    {access.trialActive && !active && <p className="notice-message">無料体験中です。{access.trialExpiresAt && <>終了：{new Date(access.trialExpiresAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}。</>}終了後にプランを選べます。カード登録・自動課金はありません。</p>}
    {access.trialActive && !active && <p>体験終了後の日本での通常価格は、個人プランが月300円・年3,000円、家族プランが月480円・年4,800円です。</p>}
    {active && <p>{planName(access.planId)}を利用中です。プラン変更は契約元の管理画面で行えます。</p>}
    {!active && !access.trialActive && !access.canPurchase && !anonymous && <p className="read-only-note">契約については、家族の契約者に確認してください。</p>}
    {anonymous && <p>購入・復元にはアカウント登録が必要です。</p>}
    {showPurchaseOptions && purchase.products.map(product => {
      const display = productPresentation(product);
      const period = product.id.endsWith("monthly") ? "月額" : "年額";
      return <div key={product.id} style={{ marginTop: 16 }}>
        <p><strong>{product.name}</strong></p>
        {display.reference && <p><strong>{period} {display.price}</strong><br /><small>日本での通常価格（税込）</small></p>}
        <button className="primary-button" type="button" disabled={disabled || !display.purchasable} onClick={() => { void purchase.act(product.id); }}>
          {display.reference ? `${period}プランをAppleで確認` : `${period} ${display.price}で購入（${period === "月額" ? "1か月" : "1年間"}）`}
        </button>
      </div>;
    })}
    {showPurchaseOptions && purchase.products.some(product => productPresentation(product).reference) && <p className="read-only-note">Appleの価格情報に通貨の違いがあるため、日本の通常価格を案内しています。購入前にAppleの確認画面で金額をご確認ください。</p>}
    {showPurchaseOptions && !purchase.products.length && <p>Appleの価格を確認しています。表示されない場合は下のボタンで再確認してください。</p>}
    {showPurchaseOptions && <button className="purchase-secondary" type="button" disabled={disabled} onClick={() => { void purchase.refreshPrices(); }}>価格を再確認</button>}
    <p className="read-only-note">有料プランを購入すると、自動更新の定期購入が始まります。支払いはApple Accountに請求されます。期間終了の24時間前までに解約しない限り更新されます。購入後の変更・解約はAppleの契約管理から行えます。</p>
    <p><a href="https://kondate-bay.vercel.app/terms" target="_blank" rel="noreferrer">利用規約</a> · <a href="https://kondate-bay.vercel.app/privacy" target="_blank" rel="noreferrer">プライバシーポリシー</a></p>
    <button className="purchase-secondary" type="button" disabled={disabled} onClick={() => { void purchase.act(); }}>購入を復元</button>{" "}
    <button className="purchase-secondary" type="button" disabled={purchase.busy || !online} onClick={() => { void purchase.manage(); }}>Appleの契約を管理・プラン変更</button>
    {purchase.busy && <p role="status">購入情報を確認しています…</p>}
    {purchase.message && <p className="notice-message" role="status">{purchase.message}</p>}
    {purchase.error && <p className="error-message" role="alert">{purchase.error}</p>}
  </section>;
}
