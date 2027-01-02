import { FirstWeekSetup } from "./FirstWeekSetup";
import { GuestApp } from "./GuestApp";
import { PlanningSetupRequired } from "./planningAccess";
import { ApplePurchaseCard, useApplePurchases } from "./MobilePurchases";
import { signupValidationMessage } from "./signupValidation";
import { Menu } from "./MobileMenu";
import { Planner } from "./MobilePlanner";
import { ReminderEditor } from "./ContentSections";
import { MobileTodayDinner } from "./MobileTodayDinner";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { isConfigured, supabase } from "./supabase";
import { clearReminderSettings, defaultReminderSettings, loadReminderSettings, remindersAvailable,
  renewReminderSchedules, saveReminderSettings, type ReminderSettings } from "./reminders";
import { loadShopping, performShoppingAction, saveShoppingChecked, type ShoppingAction, type ShoppingItem, type ShoppingSnapshot } from "./shopping";
import { ShoppingAccessError, ShoppingSessionError } from "./shopping";
import { clearShoppingCache, loadShoppingCache, saveShoppingCache } from "./shoppingCache";
import { ShoppingMutationQueue, type ShoppingChange } from "./shoppingQueue";
import { loadToday, type TodaySnapshot } from "./today";
import { loadAccountPreview, type AccountPreview } from "./account";
import { planName } from "./purchasePresentation";
import { createFamilyInvite, loadFamilyInvites, revokeFamilyInvite, type FamilyInvite } from "./invites";
import { loadFamilySize, saveFamilySize, type FamilySizeSettings } from "./familySize";
import { checkAccountDeletion, requestAccountDeletion, type DeletionStatus } from "./deletion";

const deletionReceiptKey = "kondate-account-deletion-receipt-v1";

export function App() {
  const [showAuth, setShowAuth] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup" | "reset">("login");
  const [authNotice, setAuthNotice] = useState("");
  const [confirmationNeeded, setConfirmationNeeded] = useState(false);
  const [resendAfter, setResendAfter] = useState(0);
  const authReady = useRef(false);
  const cacheGeneration = useRef(0);
  const mutationQueue = useRef<ShoppingMutationQueue | null>(null);
  const shoppingRevision = useRef(0);
  const cacheWrite = useRef<Promise<void>>(Promise.resolve());
  const freshOwner = useRef<string | null>(null);
  const lastResumeRefresh = useRef(0);
  const currentUserId = useRef<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [cachedOnly, setCachedOnly] = useState(false);
  const [snapshot, setSnapshot] = useState<ShoppingSnapshot | null>(null);
  const [todaySnapshot, setTodaySnapshot] = useState<TodaySnapshot | null>(null);
  const [todayError, setTodayError] = useState("");
  const [setupRequired, setSetupRequired] = useState(false);
  const [activeTab, setActiveTab] = useState<"today" | "planner" | "menu" | "shopping" | "settings">("today");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [newItemName, setNewItemName] = useState("");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const [refreshEpoch, setRefreshEpoch] = useState(0);
  const purchase = useApplePurchases(accessToken, userId, online, () => setRefreshEpoch(value => value + 1));
  const [restoringSession, setRestoringSession] = useState(isConfigured && Capacitor.isNativePlatform());
  const [reminderSettings, setReminderSettings] = useState<ReminderSettings>(defaultReminderSettings);
  const [reminderBusy, setReminderBusy] = useState(false);
  const [reminderMessage, setReminderMessage] = useState("");
  const [accountPreview, setAccountPreview] = useState<AccountPreview | null>(null);
  const [accountError, setAccountError] = useState("");
  const [familyInvites, setFamilyInvites] = useState<FamilyInvite[]>([]);
  const [inviteError, setInviteError] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [familySize, setFamilySize] = useState<FamilySizeSettings | null>(null);
  const [adultCountDraft, setAdultCountDraft] = useState("");
  const [childCountDraft, setChildCountDraft] = useState("");
  const [familySizeError, setFamilySizeError] = useState("");
  const [familySizeMessage, setFamilySizeMessage] = useState("");
  const [familySizeBusy, setFamilySizeBusy] = useState(false);
  const [deletionReceipt, setDeletionReceipt] = useState(() => localStorage.getItem(deletionReceiptKey));
  const [deletionStatus, setDeletionStatus] = useState<DeletionStatus["status"] | null>(null);
  const [deletionConfirmation, setDeletionConfirmation] = useState("");
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionError, setDeletionError] = useState("");

  useEffect(() => () => {
    // 家族への参加画面へ移るとき、以前の画面からの保存を止める。
    cacheGeneration.current += 1;
    mutationQueue.current?.cancel();
  }, []);

  useEffect(() => {
    if (!deletionReceipt || !online) return;
    let cancelled = false;
    void checkAccountDeletion(deletionReceipt).then((result) => {
      if (!cancelled) { setDeletionStatus(result.status); setDeletionError(""); }
    }).catch((cause: unknown) => {
      if (!cancelled) setDeletionError(displayError(cause, "退会の状況を確認できませんでした。"));
    });
    return () => { cancelled = true; };
  }, [deletionReceipt, online]);

  const cacheShopping = useCallback((value: ShoppingSnapshot, ownerId: string) => {
    const generation = cacheGeneration.current;
    cacheWrite.current = cacheWrite.current.catch(() => {}).then(async () => {
      if (generation === cacheGeneration.current) await saveShoppingCache(ownerId, value);
    });
    void cacheWrite.current.catch(() => setNotice("端末への保存ができませんでした。圏外での閲覧は利用できない可能性があります。"));
  }, []);

  const acceptShopping = useCallback((value: ShoppingSnapshot, ownerId: string) => {
    if (mutationQueue.current?.pending) return;
    freshOwner.current = ownerId;
    lastResumeRefresh.current = Date.now();
    setSnapshot(value);
    setCachedOnly(false);
    cacheShopping(value, ownerId);
  }, [cacheShopping]);

  async function discardShoppingCache() {
    cacheGeneration.current += 1;
    await cacheWrite.current.catch(() => {});
    await clearShoppingCache();
  }

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => { mutationQueue.current?.cancel(); setSaving(false); setOnline(false); };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!accessToken) return;
    const refreshWhenVisible = (event: Event) => {
      if (document.visibilityState === "visible") {
        if (!navigator.onLine || mutationQueue.current?.pending) return;
        if (event.type !== "online" && Date.now() - lastResumeRefresh.current < 30_000) return;
        lastResumeRefresh.current = Date.now();
        setRefreshEpoch((value) => value + 1);
        void renewReminderSchedules().catch(() => setReminderMessage("通知を確認できませんでした。設定を開いて確認してください。"));
      }
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("online", refreshWhenVisible);
    return () => {
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("online", refreshWhenVisible);
    };
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken || !remindersAvailable()) return;
    let cancelled = false;
    let listener: PluginListenerHandle | undefined;
    void loadReminderSettings().then((settings) => {
      if (!cancelled) setReminderSettings(settings);
      return renewReminderSchedules();
    }).catch(() => {
      if (!cancelled) setReminderMessage("通知設定を読み込めませんでした。");
    });
    void LocalNotifications.addListener("localNotificationActionPerformed", ({ notification }) => {
      const tab = notification.extra?.tab;
      if (tab === "today" || tab === "shopping") setActiveTab(tab);
    }).then((handle) => {
      if (cancelled) void handle.remove();
      else listener = handle;
    });
    return () => { cancelled = true; void listener?.remove(); };
  }, [accessToken]);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    let restoreGeneration = 0;
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") {
        if (session) {
          const generation = restoreGeneration;
          if (!navigator.onLine) {
            authReady.current = true;
            currentUserId.current = session.user.id;
            setUserId(session.user.id);
            setAccessToken(session.access_token);
            setRestoringSession(false);
            return;
          }
          // 認証イベント内で別のSupabase操作を待つと停止するため、次のタスクで確認する。
          window.setTimeout(() => {
            if (!active || generation !== restoreGeneration) return;
            void Promise.resolve(client.rpc("ensure_current_user_household")).then(({ error: householdError }) => {
              if (!active || generation !== restoreGeneration) return;
              if (householdError) {
                setError("家族の情報を確認できませんでした。接続を確認して再度お試しください。");
                setRestoringSession(false);
                return;
              }
              authReady.current = true;
              currentUserId.current = session.user.id;
              setUserId(session.user.id);
              setAccessToken(session.access_token);
              setRestoringSession(false);
            }).catch(() => {
              if (active && generation === restoreGeneration) {
                setError("接続できませんでした。通信を確認してください。");
                setRestoringSession(false);
              }
            });
          }, 0);
        } else setRestoringSession(false);
        return;
      }
      restoreGeneration += 1;
      if (!session) {
        setShowAuth(false);
        authReady.current = false;
        currentUserId.current = null;
        freshOwner.current = null;
        mutationQueue.current?.cancel();
        setSaving(false);
        setAccessToken(null);
        setUserId(null);
        setSnapshot(null);
        setTodaySnapshot(null);
        setAccountPreview(null);
        setAccountError("");
        setFamilyInvites([]);
        setFamilySize(null);
        if (event === "SIGNED_OUT") void discardShoppingCache().catch(() => {});
      } else if (authReady.current) {
        if (currentUserId.current && currentUserId.current !== session.user.id) {
          mutationQueue.current?.cancel();
          setSaving(false);
          setSnapshot(null);
          setAccountPreview(null);
          setAccountError("");
          setFamilyInvites([]);
          setFamilySize(null);
        }
        currentUserId.current = session.user.id;
        setUserId(session.user.id);
        setAccessToken(session.access_token);
      }
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!accessToken || !userId) return;
    let cancelled = false;
    const revision = shoppingRevision.current;
    if (!online) {
      void loadShoppingCache(userId).then((value) => {
        if (!cancelled && revision === shoppingRevision.current) {
          setLoading(false);
          setSnapshot(value);
          setCachedOnly(true);
          setError(value ? "" : "保存済みのリストがありません。接続してリストを保存してください。");
        }
      }).catch(() => {
        if (!cancelled && revision === shoppingRevision.current) { setLoading(false); setError("保存済みのリストを読み込めませんでした。"); }
      });
      return () => { cancelled = true; };
    }
    let fresh = false;
    if (freshOwner.current !== userId) {
      void loadShoppingCache(userId).then((value) => {
        if (value && !cancelled && !fresh && revision === shoppingRevision.current) {
          setSnapshot(value); setCachedOnly(true);
        }
      }).catch(() => {});
    }
    void loadShopping(accessToken).then((value) => {
      fresh = true;
      if (!cancelled && revision === shoppingRevision.current) {
        acceptShopping(value, userId);
        setError("");
      }
    }).catch((cause: unknown) => {
      fresh = true;
      if (cancelled || revision !== shoppingRevision.current) return;
      if (cause instanceof ShoppingAccessError || cause instanceof ShoppingSessionError) {
        setSnapshot(null);
        setCachedOnly(false);
        void discardShoppingCache().catch(() => {});
        setError(displayError(cause, "買い物リストを読み込めませんでした。"));
      } else {
        void loadShoppingCache(userId).then((value) => {
          if (cancelled || revision !== shoppingRevision.current) return;
          setSnapshot(value);
          setCachedOnly(true);
          setError(value ? "" : "保存済みのリストがありません。接続してリストを保存してください。");
        }).catch(() => {
          if (!cancelled && revision === shoppingRevision.current) setError(displayError(cause, "買い物リストを読み込めませんでした。"));
        });
      }
    }).finally(() => { if (!cancelled && revision === shoppingRevision.current) setLoading(false); });
    return () => { cancelled = true; };
  }, [accessToken, userId, online, refreshEpoch, acceptShopping]);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    void loadToday(accessToken).then((value) => {
      if (!cancelled) { setTodaySnapshot(value); setTodayError(""); setSetupRequired(false); }
    }).catch((cause: unknown) => {
      if (!cancelled) {
        setTodaySnapshot(null);
        setSetupRequired(cause instanceof PlanningSetupRequired);
        setTodayError(displayError(cause, "今日の献立を読み込めませんでした。"));
      }
    });
    return () => { cancelled = true; };
  }, [accessToken, refreshEpoch]);

  useEffect(() => {
    if (!accessToken || !todaySnapshot?.today.date) return;
    const nextDay = Date.parse(`${todaySnapshot.today.date}T00:00:00+09:00`) + 86_400_000;
    if (!Number.isFinite(nextDay)) return;
    // 画面を開いたままでも、日付が変わったら通常人数の新しい献立を取得する。
    const timer = window.setTimeout(() => setRefreshEpoch(value => value + 1), Math.max(0, nextDay - Date.now() + 1000));
    return () => window.clearTimeout(timer);
  }, [accessToken, todaySnapshot?.today.date]);

  useEffect(() => {
    if (!accessToken || activeTab !== "settings") return;
    if (!online) return;
    let cancelled = false;
    void loadAccountPreview(accessToken).then((value) => {
      if (!cancelled) { setAccountPreview(value); setAccountError(""); }
    }).catch((cause: unknown) => {
      if (!cancelled) { setAccountPreview(null); setAccountError(displayError(cause, "アカウント情報を読み込めませんでした。")); }
    });
    return () => { cancelled = true; };
  }, [accessToken, activeTab, online, refreshEpoch]);

  useEffect(() => {
    if (!accessToken || activeTab !== "settings" || !online) return;
    let cancelled = false;
    void loadFamilySize(accessToken).then((value) => {
      if (cancelled) return;
      setFamilySize(value);
      setAdultCountDraft(String(value.adultCount));
      setChildCountDraft(String(value.childCount));
      setFamilySizeError("");
    }).catch((cause: unknown) => {
      if (!cancelled) { setFamilySize(null); setFamilySizeError(displayError(cause, "家族の人数を読み込めませんでした。")); }
    });
    return () => { cancelled = true; };
  }, [accessToken, activeTab, online, refreshEpoch]);

  useEffect(() => {
    if (!accessToken || activeTab !== "settings" || !online || !accountPreview || accountPreview.account.isAnonymous) return;
    let cancelled = false;
    void loadFamilyInvites(accessToken).then((value) => {
      if (!cancelled) { setFamilyInvites(value); setInviteError(""); }
    }).catch((cause: unknown) => {
      if (!cancelled) setInviteError(displayError(cause, "招待リンクを読み込めませんでした。"));
    });
    return () => { cancelled = true; };
  }, [accessToken, activeTab, online, accountPreview, refreshEpoch]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError("");
    setAuthNotice("");
    try {
      if (authMode === "reset") {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${import.meta.env.VITE_API_BASE_URL}/auth/callback?next=/reset-password`,
        });
        if (resetError) { setError("メールを送信できませんでした。接続を確認してください。"); return; }
        setAuthNotice("再設定用のメールを送信しました。メールのリンクからWeb版で変更後、アプリでログインしてください。");
        return;
      }
      if (authMode === "signup") {
        const validationMessage = signupValidationMessage(displayName, password, passwordConfirmation);
        if (validationMessage) {
          setError(validationMessage);
          return;
        }
        const { data, error: signUpError } = await supabase.auth.signUp({
          email, password,
          options: { data: { display_name: displayName.trim() },
            emailRedirectTo: `${import.meta.env.VITE_API_BASE_URL}/auth/callback?next=/app` },
        });
        if (signUpError) { setError("登録できませんでした。入力内容を確認してください。"); return; }
        if (!data.session) {
          setConfirmationNeeded(true);
          setAuthNotice("確認メールを送りました。メールの案内に沿って確認した後、この画面からログインしてください。もう一度登録する必要はありません。");
          setPassword("");
          setPasswordConfirmation("");
          setAuthMode("login");
          return;
        }
        const { error: householdError } = await supabase.rpc("ensure_current_user_household");
        if (householdError) { await supabase.auth.signOut(); setError("家族の初期設定が完了しませんでした。もう一度ログインしてください。"); return; }
        authReady.current = true;
        currentUserId.current = data.session.user.id;
        setUserId(data.session.user.id);
        setAccessToken(data.session.access_token);
        return;
      }
      const { data, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      if (signInError || !data.session) {
        const unconfirmed = signInError?.code === "email_not_confirmed";
        setConfirmationNeeded(unconfirmed);
        setError(unconfirmed ? "メールアドレスの確認が必要です。確認メールを開くか、下のボタンで再送してください。" : "ログインできませんでした。メールアドレスとパスワードを確認してください。");
        return;
      }
      const { error: householdError } = await supabase.rpc("ensure_current_user_household");
      if (householdError) { await supabase.auth.signOut(); setError("家族の情報を確認できませんでした。もう一度お試しください。"); return; }
      authReady.current = true;
      currentUserId.current = data.session.user.id;
      setUserId(data.session.user.id);
      setAccessToken(data.session.access_token);
    } catch {
      setError("操作を完了できませんでした。接続を確認してください。");
    } finally {
      setBusy(false);
      setPassword("");
    }
  }

  async function resendConfirmation() {
    if (!supabase || busy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError("登録したメールアドレスを入力してください。"); return; }
    if (Date.now() < resendAfter) { setAuthNotice("少し待ってから再送してください。先ほど届いたメールもご確認ください。"); return; }
    setBusy(true); setError("");
    try {
      const { error } = await supabase.auth.resend({ type: "signup", email: email.trim(), options: { emailRedirectTo: `${import.meta.env.VITE_API_BASE_URL}/auth/callback?next=/app` } });
      if (error) { setError("確認メールを送信できませんでした。少し待ってから再度お試しください。"); return; }
      setResendAfter(Date.now() + 60000);
      setAuthNotice("確認が必要な場合はメールが届きます。最新のメールを開いてください。すでにログインできる場合、再確認は不要です。");
    } catch { setError("通信を確認して、再送してください。"); }
    finally { setBusy(false); }
  }

  async function refresh() {
    if (!accessToken || !userId || loading || saving || actionBusy || !online) return;
    setLoading(true);
    setError("");
    try {
      acceptShopping(await loadShopping(accessToken), userId);
    } catch (cause) {
      if (cause instanceof ShoppingAccessError || cause instanceof ShoppingSessionError) {
        setSnapshot(null);
        await discardShoppingCache();
      } else setCachedOnly(true);
      setError(displayError(cause, "買い物リストを読み込めませんでした。"));
    } finally {
      setLoading(false);
    }
  }

  async function queueChange(change: ShoppingChange) {
    if (!accessToken || !userId || !snapshot || !online || cachedOnly || actionBusy || loading) return;
    setError("");
    setNotice("");
    let queue = mutationQueue.current;
    if (!queue?.pending) {
      const ownerId = userId;
      const current = () => currentUserId.current === ownerId && mutationQueue.current === queue;
      queue = new ShoppingMutationQueue(snapshot, {
        execute: (confirmed, operation) => operation.kind === "check"
          ? saveShoppingChecked(accessToken, confirmed, { ...operation.item, checked: !operation.checked })
          : performShoppingAction(accessToken, confirmed, operation.kind === "add"
            ? { action: "add", name: operation.item.name }
            : operation.kind === "delete"
            ? { action: "delete", id: operation.id }
            : { action: "dismiss", category: operation.item.category, name: operation.item.name, position: operation.item.position }),
        reload: () => loadShopping(accessToken),
        onState: (value, pending) => { if (current()) { setSnapshot(value); setSaving(pending > 0); } },
        onConfirmed: (value) => { if (current()) { lastResumeRefresh.current = Date.now(); cacheShopping(value, ownerId); } },
        onError: (cause) => {
          if (!current()) return;
          if (cause instanceof ShoppingAccessError || cause instanceof ShoppingSessionError) {
            setSnapshot(null);
            setSaving(false);
            void discardShoppingCache().catch(() => {});
          }
          setError(displayError(cause, "保存できませんでした。接続を確認してください。"));
        },
      });
      mutationQueue.current = queue;
    }
    shoppingRevision.current += 1;
    queue.enqueue(change);
  }

  async function toggleItem(item: ShoppingItem) {
    if (!item.pending) await queueChange({ kind: "check", item, checked: !item.checked });
  }

  async function runAction(action: ShoppingAction, successMessage: string) {
    if (!accessToken || !userId || !snapshot || !online || cachedOnly || actionBusy || saving || loading) return;
    setActionBusy(true);
    setError("");
    setNotice("");
    try {
      acceptShopping(await performShoppingAction(accessToken, snapshot, action), userId);
      setNotice(successMessage);
      if (action.action === "add") setNewItemName("");
    } catch (cause) {
      if (cause instanceof ShoppingAccessError || cause instanceof ShoppingSessionError) { setSnapshot(null); await discardShoppingCache(); }
      setError(displayError(cause, "保存できませんでした。接続を確認してください。"));
    } finally {
      setActionBusy(false);
    }
  }

  async function signOut() {
    authReady.current = false;
    currentUserId.current = null;
    freshOwner.current = null;
    mutationQueue.current?.cancel();
    setSaving(false);
    try { await discardShoppingCache(); }
    catch { setError("端末内の保存済みリストを削除できませんでした。端末の保存領域を確認してください。"); }
    try { await clearReminderSettings(); }
    catch { setError("端末の通知を解除できませんでした。端末の設定で通知をOFFにしてください。"); }
    await supabase?.auth.signOut();
    setAccessToken(null);
    setUserId(null);
    setSnapshot(null);
    setCachedOnly(false);
    setTodaySnapshot(null);
    setAccountPreview(null);
    setAccountError("");
    setFamilyInvites([]);
    setInviteError("");
    setFamilySize(null);
    setFamilySizeError("");
    setFamilySizeMessage("");
    setReminderSettings(defaultReminderSettings);
    setNotice("");
  }

  async function saveReminders() {
    setReminderBusy(true);
    setReminderMessage("");
    try {
      await saveReminderSettings(reminderSettings);
      setReminderMessage("通知設定を保存しました。次の予定時刻に端末でお知らせします。");
    } catch (cause) {
      setReminderMessage(displayError(cause, "通知設定を保存できませんでした。"));
    } finally {
      setReminderBusy(false);
    }
  }

  async function createInvite() {
    if (!accessToken || !online || inviteBusy) return;
    setInviteBusy(true);
    setInviteError("");
    try {
      const invite = await createFamilyInvite(accessToken);
      setFamilyInvites((current) => [invite, ...current]);
    } catch (cause) {
      setInviteError(displayError(cause, "招待リンクを作成できませんでした。"));
    } finally {
      setInviteBusy(false);
    }
  }

  async function shareInvite(invite: FamilyInvite) {
    try {
      if (navigator.share) await navigator.share({ title: "きょうのごはん 家族への招待", url: invite.url });
      else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(invite.url);
      else throw new Error("この端末では共有できません。リンクを長押ししてコピーしてください。");
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setInviteError(displayError(cause, "共有できませんでした。リンクを長押ししてコピーしてください。"));
    }
  }

  async function revokeInvite(invite: FamilyInvite) {
    if (!accessToken || !online || inviteBusy || !window.confirm("この招待リンクを使えなくしますか？")) return;
    setInviteBusy(true);
    setInviteError("");
    try {
      await revokeFamilyInvite(accessToken, invite.id);
      setFamilyInvites((current) => current.filter((item) => item.id !== invite.id));
    } catch (cause) {
      setInviteError(displayError(cause, "招待リンクを解除できませんでした。"));
    } finally {
      setInviteBusy(false);
    }
  }

  async function saveFamilySizeSettings() {
    if (!accessToken || !online || familySizeBusy || !familySize) return;
    if (!/^[1-9][0-9]*$/.test(adultCountDraft) || !/^(0|[1-9][0-9]*)$/.test(childCountDraft)) {
      setFamilySizeError("大人は1〜10人、子どもは0〜10人で入力してください。");
      return;
    }
    const adult = Number(adultCountDraft);
    const child = Number(childCountDraft);
    if (adult < 1 || adult > 10 || child < 0 || child > 10) {
      setFamilySizeError("大人は1〜10人、子どもは0〜10人で入力してください。");
      return;
    }
    setFamilySizeBusy(true);
    setFamilySizeError("");
    setFamilySizeMessage("");
    try {
      const saved = await saveFamilySize(accessToken, adult, child);
      setFamilySize(saved);
      setAdultCountDraft(String(saved.adultCount));
      setChildCountDraft(String(saved.childCount));
      setFamilySizeMessage("家族の人数を保存しました。献立と買い物を更新します。");
      setRefreshEpoch((value) => value + 1);
    } catch (cause) {
      setFamilySizeError(displayError(cause, "家族の人数を保存できませんでした。"));
    } finally {
      setFamilySizeBusy(false);
    }
  }

  async function deleteAccount() {
    if (!accessToken || !online || deletionBusy || deletionConfirmation !== "削除") return;
    if (!window.confirm("このアカウントを削除します。元に戻せません。続けますか？")) return;
    setDeletionBusy(true);
    setDeletionError("");
    try {
      const result = await requestAccountDeletion(accessToken);
      setDeletionReceipt(result.receipt);
      setDeletionStatus(result.status);
      try { localStorage.setItem(deletionReceiptKey, result.receipt); }
      catch { setDeletionError("受付番号を端末に保存できませんでした。この画面の番号を控えてください。"); }
      await signOut();
    } catch (cause) {
      setDeletionError(displayError(cause, "退会を受け付けられませんでした。"));
    } finally {
      setDeletionBusy(false);
    }
  }

  async function refreshDeletionStatus() {
    if (!deletionReceipt || !online || deletionBusy) return;
    setDeletionBusy(true);
    setDeletionError("");
    try { setDeletionStatus((await checkAccountDeletion(deletionReceipt)).status); }
    catch (cause) { setDeletionError(displayError(cause, "退会の状況を確認できませんでした。")); }
    finally { setDeletionBusy(false); }
  }

  const items = snapshot ? [
    ...snapshot.groups.flatMap((group) => group.items),
    ...snapshot.manualItems,
  ] : [];
  const remaining = items.filter((item) => !item.checked).length;
  const shoppingReadOnly = !online || cachedOnly;

  return <div className="app-shell">
    <header className="top-bar">
      <div className="brand-mark" aria-hidden="true">食</div>
      <div>
        <p className="eyebrow">毎日の献立と買い物</p>
        <p className="brand-name">きょうのごはん</p>
      </div>
      {accessToken && <button className="text-button signout" type="button" onClick={() => void signOut()}>ログアウト</button>}
    </header>

    <main>
      {!accessToken && !restoringSession && !showAuth && !deletionReceipt ? <GuestApp onLogin={() => { setShowAuth(true); setError(""); setAuthNotice(""); }} /> : !isConfigured ? <section className="card setup-message" role="alert">
        <h1>接続設定を確認してください</h1>
        <p>アプリの認証先がまだ設定されていません。開発用の設定を確認してください。</p>
      </section> : deletionReceipt ? <section className="login-card">
        <span className="section-tag">ACCOUNT</span><h1>退会の状況</h1>
        <p>{deletionStatus === "completed" ? "アカウントの削除が完了しました。" : "退会を受け付け、処理を続けています。"}</p>
        <p className="hint">受付番号：{deletionReceipt}</p>
        {deletionStatus !== "completed" && <button className="primary-button" type="button" disabled={!online || deletionBusy}
          onClick={() => void refreshDeletionStatus()}>{deletionBusy ? "確認中…" : "状況を再確認"}</button>}
        {deletionError && <p className="error-message" role="alert">{deletionError}</p>}
        {deletionStatus === "completed" && <button type="button" className="text-button" onClick={() => {
          localStorage.removeItem(deletionReceiptKey); setDeletionReceipt(null); setDeletionStatus(null);
        }}>ログイン画面へ</button>}
      </section> : restoringSession ? <p className="loading" role="status">ログイン状態を確認中…</p> : !accessToken ? <section className="login-card">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => { setShowAuth(false); setPassword(""); setPasswordConfirmation(""); }}>登録せずに使う</button>
        <span className="section-tag">きょうのごはん</span>
        <h1>{authMode === "signup" ? "無料で始める" : authMode === "reset" ? "パスワードを再設定" : <>今日の献立も、<br />買い物も、手のひらに。</>}</h1>
        <p>{authMode === "login" ? "家族共有・同期にはログインが必要です。登録なしでも端末内で献立・買い物を利用できます。" :
          authMode === "signup" ? "メールで確認後、家族の献立を使い始められます。" : "登録したメールアドレスを入力してください。"}</p>
        <form onSubmit={(event) => void submitAuth(event)}>
          {authMode === "signup" && <><label htmlFor="display-name">表示名</label>
            <input id="display-name" type="text" autoComplete="name" maxLength={40} value={displayName}
              onChange={(event) => setDisplayName(event.target.value)} required /></>}
          <label htmlFor="email">メールアドレス</label>
          <input id="email" type="email" autoComplete="email" value={email}
            onChange={(event) => setEmail(event.target.value)} required />
          {authMode !== "reset" && <><label htmlFor="password">パスワード</label>
            <input id="password" type="password" autoComplete={authMode === "signup" ? "new-password" : "current-password"}
              minLength={authMode === "signup" ? 8 : undefined} maxLength={128} value={password}
              onChange={(event) => setPassword(event.target.value)} required /></>}
          {authMode === "signup" && <><label htmlFor="password-confirmation">パスワード（確認）</label>
            <input id="password-confirmation" type="password" autoComplete="new-password" minLength={8} maxLength={128}
              value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} required />
            <p className="hint">同じパスワードをもう一度入力してください。</p></>}
          {authMode === "signup" && <p className="hint">登録から30日間、献立・買い物・家族共有を無料で試せます。カード登録・自動課金はありません。</p>}
          <button className="primary-button" type="submit" disabled={busy}>{busy ? "確認中…" :
            authMode === "signup" ? "登録する" : authMode === "reset" ? "再設定メールを送る" : "ログイン"}</button>
        </form>
        {error && <p className="error-message" role="alert">{error}</p>}
        {authNotice && <p className="notice-message" role="status">{authNotice}</p>}
        {authMode === "login" && confirmationNeeded && <button type="button" className="purchase-secondary" disabled={busy} onClick={() => void resendConfirmation()}>確認メールを再送</button>}
        <div className="auth-links">
          {authMode !== "login" && <button type="button" onClick={() => { setAuthMode("login"); setError(""); setAuthNotice(""); }}>ログインへ戻る</button>}
          {authMode === "login" && <><button type="button" onClick={() => { setAuthMode("signup"); setError(""); setAuthNotice(""); }}>無料で始める</button>
            <button type="button" onClick={() => { setAuthMode("reset"); setError(""); setAuthNotice(""); }}>パスワードを忘れた</button></>}
        </div>
        <p className="hint">ログイン状態はこの端末の安全な保存領域で管理します。</p>
      </section> : <>
        <nav className="mobile-tabs" aria-label="主な画面">
          <button type="button" aria-current={activeTab === "today" ? "page" : undefined} onClick={() => setActiveTab("today")}>今日</button>
          <button type="button" aria-current={activeTab === "planner" ? "page" : undefined} onClick={() => setActiveTab("planner")}>献立</button>
          <button type="button" aria-current={activeTab === "shopping" ? "page" : undefined} onClick={() => setActiveTab("shopping")}>買い物</button>
          <button type="button" aria-current={activeTab === "menu" ? "page" : undefined} onClick={() => setActiveTab("menu")}>メニュー</button>
          <button type="button" aria-current={activeTab === "settings" ? "page" : undefined} onClick={() => setActiveTab("settings")}>設定</button>
        </nav>
        {activeTab === "menu" && accessToken ? <Menu key={userId} userId={userId} accessToken={accessToken} online={online} onOpenPlans={() => setActiveTab("settings")} onSaved={() => setRefreshEpoch(value=>value+1)} /> : activeTab === "planner" && accessToken ? <Planner key={userId} accessToken={accessToken} online={online} onSaved={() => setRefreshEpoch((value) => value + 1)} /> : activeTab === "settings" ? <section className="settings-page">
          <div className="page-heading"><span className="section-tag">SETTINGS</span><h1>お知らせ</h1>
            <p>必要な通知だけを、この端末で受け取れます。初期設定はOFFです。</p></div>
          {remindersAvailable() ? <>
            <ReminderEditor title="買い物" description="買い物リストを確認する時間"
              value={reminderSettings.shopping} onChange={(shopping) => setReminderSettings({ ...reminderSettings, shopping })} />
            <ReminderEditor title="仕込み" description="今日の段取りを確認する時間"
              value={reminderSettings.preparation} onChange={(preparation) => setReminderSettings({ ...reminderSettings, preparation })} />
            <button className="primary-button" type="button" disabled={reminderBusy} onClick={() => void saveReminders()}>
              {reminderBusy ? "保存中…" : "通知設定を保存"}</button>
            {reminderMessage && <p className="notice-message" role="status">{reminderMessage}</p>}
            <p className="read-only-note">通知は端末の状況により遅れる場合があります。ログアウトすると予約は解除されます。</p>
          </> : <p className="read-only-note">通知はスマホアプリで設定できます。</p>}
          <section className="account-card">
            <h2>アカウントと契約</h2>
            {!online && <p className="read-only-note">契約と家族の情報は、接続しているときに確認できます。</p>}
            {online && accountError && <p className="error-message" role="alert">{accountError}</p>}
            {online && !accountPreview && !accountError && <p className="read-only-note" role="status">アカウント情報を確認中…</p>}
            {online && accountPreview && <>
              <p>{accountPreview.account.displayName}さんの家族アカウント：{accountPreview.household.memberCount}人</p>
              <p>{accountPreview.subscription.active ? `${planName(accountPreview.access.planId)}を利用中` : accountPreview.access.trialActive ? "無料体験中" : "無料プラン"}</p>
              {accountPreview.subscription.provider === "stripe" && <p className="read-only-note">契約はWeb版から管理できます。</p>}
            </>}
          </section>
          {accountPreview && <ApplePurchaseCard purchase={purchase} active={accountPreview.subscription.active} access={accountPreview.access} anonymous={accountPreview.account.isAnonymous} online={online} />}
          <section className="account-card">
            <h2>家族の人数</h2>
            <p>献立と買い物の分量計算に使います。</p>
            {!online && <p className="read-only-note">人数の変更には通信が必要です。</p>}
            {online && !familySize && !familySizeError && <p className="read-only-note" role="status">人数を確認中…</p>}
            {online && familySize && <>
              <div className="family-size-fields">
                <label>大人<input type="number" inputMode="numeric" min="1" max="10" step="1" value={adultCountDraft}
                  onChange={(event) => { setAdultCountDraft(event.target.value); setFamilySizeMessage(""); }} /></label>
                <label>子ども<input type="number" inputMode="numeric" min="0" max="10" step="1" value={childCountDraft}
                  onChange={(event) => { setChildCountDraft(event.target.value); setFamilySizeMessage(""); }} /></label>
              </div>
              <button className="primary-button" type="button" disabled={familySizeBusy} onClick={() => void saveFamilySizeSettings()}>
                {familySizeBusy ? "保存中…" : "人数を保存"}</button>
            </>}
            {familySizeError && <p className="error-message" role="alert">{familySizeError}</p>}
            {familySizeMessage && <p className="notice-message" role="status">{familySizeMessage}</p>}
          </section>
          {online && accountPreview && !accountPreview.account.isAnonymous && <section className="account-card">
            <h2>家族を招待</h2>
            <p>招待リンクを家族に送ると、同じ献立と買い物リストを使えます。</p>
            {!accountPreview.access.canShare && <p className="read-only-note">家族の招待・共有には家族プランが必要です。個人プランを利用中の場合は、契約管理でプランを変更できます。</p>}
            {accountPreview.access.canShare && <button className="primary-button" type="button"
              disabled={!online || inviteBusy} onClick={() => void createInvite()}>{inviteBusy ? "作成中…" : "招待リンクを作る"}</button>}
            {inviteError && <p className="error-message" role="alert">{inviteError}</p>}
            {familyInvites.map((invite) => <div className="invite-entry" key={invite.id}>
              <p>有効期限：{new Date(invite.expiresAt).toLocaleString("ja-JP")}</p>
              <input type="text" readOnly aria-label="家族への招待リンク" value={invite.url} onFocus={(event) => event.target.select()} />
              {accountPreview.access.canShare && <button type="button" onClick={() => void shareInvite(invite)}>共有する</button>}
              <button type="button" disabled={inviteBusy} onClick={() => void revokeInvite(invite)}>リンクを解除</button>
            </div>)}
          </section>}
          <section className="account-card">
            <h2>退会</h2>
            <p>アカウントとあなたのプロフィールを削除します。元に戻せません。</p>
            {accountPreview && <p>{accountPreview.household.lastMember ? "家族の最後の一人のため、共有していた献立と買い物も削除します。" : "ほかの家族の献立と買い物は残し、あなたの操作履歴から名前を外します。"}</p>}
            {accountPreview?.subscription.provider === "apple" && <><p>退会してもAppleの定期購入は自動解約されません。先にAppleの契約管理で解約してください。退会すると、この購入による有料プランの利用も終了します。</p>{Capacitor.getPlatform() === "ios" && <button type="button" className="purchase-secondary" onClick={() => void purchase.manage()}>Appleの契約を管理</button>}</>}
            <p>あなたが登録した写真は削除します。不正な再利用を防ぐため、個人情報との関連を外した購入識別子を保持します。</p>
            {accountPreview?.subscription.provider === "stripe" && <p>退会しても定期購入は自動解約されません。契約元で別途解約してください。</p>}
            {!accountPreview?.deletionAvailable ? <p className="read-only-note">退会受付は準備中です。</p> : <>
              <label className="deletion-confirmation">確認のため「削除」と入力してください<input type="text" autoComplete="off"
                value={deletionConfirmation} onChange={(event) => setDeletionConfirmation(event.target.value)} /></label>
              <button className="primary-button danger-button" type="button" disabled={!online || deletionBusy || deletionConfirmation !== "削除"}
                onClick={() => void deleteAccount()}>{deletionBusy ? "処理中…" : "アカウントを削除する"}</button>
            </>}
            {deletionError && <p className="error-message" role="alert">{deletionError}</p>}
          </section>
        </section> : activeTab === "today" ? <section className="today-page">
          <div className="page-heading"><span className="section-tag">TODAY</span><h1>今日の献立</h1>
            <p>{todaySnapshot ? `${formatDate(todaySnapshot.today.date)}（${todaySnapshot.today.dow}）` :
              todayError ? "今日の内容を表示できません" : "今日の内容を確認中…"}</p></div>
          {todayError && <>
            <p className="error-message" role="alert">{todayError}</p>
            <button className="refresh-button" type="button" disabled={!online} onClick={() => {
              setTodayError("");
              setRefreshEpoch((value) => value + 1);
            }}>最新の献立を確認</button>
          </>}
          {setupRequired && accessToken && <FirstWeekSetup key={userId} accessToken={accessToken} online={online} onSaved={() => { setSetupRequired(false); setTodayError(""); setRefreshEpoch(value => value + 1); }} />}
          {todaySnapshot && <>
            <section className="today-card"><p className="section-tag">朝ごはん</p>
              <h2>{todaySnapshot.today.breakfast?.name ?? "朝ごはんの予定はありません"}</h2>
              {todaySnapshot.today.breakfast?.tasks?.length ? <ul>{todaySnapshot.today.breakfast.tasks.map((task, index) => <li key={`${index}:${task}`}>{task}</li>)}</ul> : null}
            </section>
            {accessToken && <MobileTodayDinner key={`${userId}:${todaySnapshot.today.date}`} snapshot={todaySnapshot} accessToken={accessToken} online={online}
              onSaved={state => {
                if (currentUserId.current !== userId) return;
                setTodaySnapshot(current => current?.today.date === todaySnapshot.today.date
                  ? { ...current, dinnerServingState: state, servings: state.servings } : current);
                // 人数変更後の買い物は、再取得が完了するまで古い分量を編集させない。
                shoppingRevision.current += 1;
                setCachedOnly(true);
                setRefreshEpoch(value => value + 1);
              }} />}
          </>}
          {!todaySnapshot && !todayError && <p className="loading" role="status">今日の献立を読み込み中…</p>}
        </section> : <>
        <section className="page-heading">
          <span className="section-tag">SHOPPING LIST</span>
          <h1>買い物リスト</h1>
          <p>今週、買うものだけを確認。</p>
        </section>

        {snapshot && <section className="summary-card" aria-label="買い物の進み具合">
          <div>
            <p className="summary-label">買うもの</p>
            <p className="summary-count"><strong>{remaining}</strong><span>件</span></p>
          </div>
          <div className="summary-period">
            <p>{formatDate(snapshot.period.start)}〜{formatDate(snapshot.period.end)}</p>
            <span>{snapshot.period.mode === "today" ? "今日だけ" : snapshot.period.mode === "week" ? "7日間" : "期間指定"}</span>
          </div>
        </section>}

        {snapshot && <p className={!shoppingReadOnly && !error ? "sync-status" : "sync-status stale"} role="status">
          {!shoppingReadOnly && !error ? "● 最新の買い物リスト" : online ? "● 保存済みのリスト（最新状態の確認後に変更できます）" : "● オフライン・保存済みのリスト（変更には接続が必要です）"}
          <small>取得：{formatTimestamp(snapshot.fetchedAt)}</small>
        </p>}

        {error && <p className="error-message" role="alert">{error}</p>}
        {notice && <p className="notice-message" role="status">{notice}</p>}
        {!snapshot && !error && <p className="loading" role="status">買い物リストを読み込み中…</p>}
        {snapshot && <>
          <section className="period-controls" aria-label="買い物の期間">
            <div className="period-buttons">
              <button type="button" aria-pressed={snapshot.period.mode === "today"} disabled={shoppingReadOnly || actionBusy || saving}
                onClick={() => void runAction({ action: "period", mode: "today" }, "今日のリストに切り替えました。")}>今日</button>
              <button type="button" aria-pressed={snapshot.period.mode === "week"} disabled={shoppingReadOnly || actionBusy || saving}
                onClick={() => void runAction({ action: "period", mode: "week" }, "7日間のリストに切り替えました。")}>7日間</button>
              <button type="button" aria-pressed={snapshot.period.mode === "custom"} disabled={shoppingReadOnly || actionBusy || saving}
                onClick={() => { setCustomStart(snapshot.period.start); setCustomEnd(snapshot.period.end); }}>期間指定</button>
            </div>
            {customStart && <form className="custom-period" onSubmit={(event) => {
              event.preventDefault();
              void runAction({ action: "period", mode: "custom", start: customStart, end: customEnd }, "期間を変更しました。");
            }}>
              <label>開始日<input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} required /></label>
              <label>終了日<input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} required /></label>
              <button type="submit" disabled={shoppingReadOnly || actionBusy || saving}>この期間を表示</button>
            </form>}
          </section>
          <button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading || saving || actionBusy || !online}>
            {loading ? "更新中…" : "最新のリストを確認"}
          </button>
          <form className="add-item" onSubmit={(event) => {
            event.preventDefault();
            const name = newItemName.trim();
            if (name && !shoppingReadOnly && !actionBusy && !loading) {
              void queueChange({ kind: "add", item: { source: "manual", id: crypto.randomUUID(), category: "その他",
                name, position: snapshot.manualItems.length, checked: false, pending: true } });
              setNewItemName("");
            }
          }}>
            <label htmlFor="new-item">買うものを追加</label>
            <div><input id="new-item" value={newItemName} maxLength={200} placeholder="例：牛乳"
              onChange={(event) => setNewItemName(event.target.value)} />
              <button type="submit" disabled={shoppingReadOnly || actionBusy || loading || !newItemName.trim()}>追加</button></div>
          </form>
          {items.some((item) => item.checked) && <button className="complete-button" type="button"
            disabled={shoppingReadOnly || actionBusy || saving} onClick={() => void runAction({ action: "complete" }, "買い物の完了を保存しました。")}>チェックした品を買い物完了にする</button>}
          {snapshot.latestCompletion && <button className="undo-button" type="button" disabled={shoppingReadOnly || actionBusy || saving}
            onClick={() => void runAction({ action: "undo", completionId: snapshot.latestCompletion!.id }, "直前の買い物完了を取り消しました。")}>直前の完了を取り消す</button>}
          {snapshot.groups.map((group) => <ShoppingGroup key={group.category} title={group.category} items={group.items}
            disabled={shoppingReadOnly || loading || actionBusy} onToggle={toggleItem}
            onDismiss={group.category === "調味料(在庫確認)" ? (item) => queueChange({ kind: "dismiss", item }) : undefined} />)}
          {snapshot.manualItems.length > 0 && <ShoppingGroup title="手動で追加したもの" items={snapshot.manualItems}
            disabled={shoppingReadOnly || loading || actionBusy} onToggle={toggleItem}
            onDelete={(item) => item.id ? queueChange({ kind: "delete", id: item.id }) : Promise.resolve()} />}
          {items.length === 0 && <p className="empty">この期間に買うものはありません。</p>}
          {snapshot.hasDismissedSeasonings && <button className="restore-button" type="button" disabled={shoppingReadOnly || actionBusy || saving}
            onClick={() => void runAction({ action: "restore" }, "非表示にした調味料を戻しました。")}>非表示の調味料を戻す</button>}
          {snapshot.warnings.length > 0 && <section className="warning-card">
            <h2>確認したいこと</h2>
            <ul>{snapshot.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </section>}
          <p className="read-only-note">{saving ? "変更を保存中…（続けて操作できます）" : "品物をタップするとチェックを保存します。圏外では変更できません。"}</p>
        </>}
        </>}
      </>}
    </main>
  </div>;
}

function ShoppingGroup({ title, items, disabled, onToggle, onDelete, onDismiss }: {
  title: string; items: ShoppingItem[]; disabled: boolean; onToggle: (item: ShoppingItem) => Promise<void>;
  onDelete?: (item: ShoppingItem) => Promise<void>; onDismiss?: (item: ShoppingItem) => Promise<void>;
}) {
  if (!items.length) return null;
  return <section className="shopping-group">
    <h2>{title}<span>{items.filter((item) => !item.checked).length}件</span></h2>
    <ul>{items.map((item) => <li key={`${item.source}:${item.category}:${item.name}:${item.position}`} className={item.checked ? "checked" : ""}>
      <button className="shopping-item-button" type="button" disabled={disabled || item.pending} aria-pressed={item.checked}
        aria-label={`${item.label ?? item.name}を${item.checked ? "未購入に戻す" : "購入済みにする"}`}
        onClick={() => void onToggle(item)}>
        <span className="check-symbol" aria-hidden="true">{item.checked ? "✓" : ""}</span>
        <span>{item.label ?? item.name}{item.needsReview && <small>数量確認</small>}{item.pending && <small>保存中</small>}</span>
      </button>
      {(onDelete || onDismiss) && <button className="item-delete" type="button" disabled={disabled || item.pending}
        aria-label={`${item.label ?? item.name}をリストから外す`} onClick={() => void (onDelete ?? onDismiss)?.(item)}>削除</button>}
    </li>)}</ul>
  </section>;
}

function formatDate(date: string) {
  const [, month, day] = date.split("-");
  return `${Number(month)}/${Number(day)}`;
}

function displayError(cause: unknown, fallback: string) {
  if (cause instanceof TypeError || (cause instanceof Error && /load failed|failed to fetch|networkerror/i.test(cause.message))) {
    return "データに接続できません。通信状況を確認し、時間をおいて再度お試しください。";
  }
  return cause instanceof Error ? cause.message : fallback;
}

function formatTimestamp(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "不明" : date.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
