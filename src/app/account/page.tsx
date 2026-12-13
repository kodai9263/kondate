import { ArrowLeft, CreditCard, Link2, LogOut, Save, Send } from "lucide-react";
import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/Button";
import { redirect } from "next/navigation";
import { PortalButton } from "@/components/features/billing/PortalButton";
import { getSupabaseServer, isSupabaseConfigured } from "@/lib/supabase/server";
import { createFamilyInvite, signOut, updateAccount } from "@/app/account/actions";
import { commonAllergens, getCustomAllergies, normalizeAllergies } from "@/lib/family/allergies";
import { defaultShoppingDay, formatServingLabel, normalizeFamilySize, normalizeShoppingDay, shoppingWeekdays } from "@/lib/family/servings";
import { submitAppFeedback } from "@/app/feedback/actions";
import { buildInviteUrl, normalizeInviteToken } from "@/lib/family/invites";
import { getHouseholdAccess } from "@/lib/billing/access";
import { billingPlans } from "@/lib/billing/plans";
import { FreeTrialNotice } from "@/components/features/billing/FreeTrialNotice";
import { ScrollToAccountTop } from "@/components/features/account/ScrollToAccountTop";
import { getBreakfastVersions } from "@/lib/breakfast/server";
import { BreakfastSettings } from "@/components/features/account/BreakfastSettings";
import { InviteLinkField } from "@/components/features/account/InviteLinkField";
import { RevokeInviteButton } from "@/components/features/account/RevokeInviteButton";

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  invalid: "入力内容を確認してください。",
  profile: "アカウント情報を読み込めませんでした。",
  update: "変更を保存できませんでした。時間をおいて再度お試しください。",
  invite: "招待リンクを作成できませんでした。時間をおいて再度お試しください。",
  revoke: "共有を解除できませんでした。時間をおいて再度お試しください。",
  registered: "招待の管理は、招待した家族のアカウントから行ってください。",
};

const successMessages: Record<string, string> = {
  invite: "招待リンクを作成しました。",
  updated: "変更を保存しました。",
  revoked: "共有・招待を解除しました。",
};

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ error?: string; success?: string; feedback?: string; invite?: string; save?: string }> }) {
  if (!isSupabaseConfigured()) redirect("/login?error=setup");
  const params = await searchParams;
  const supabase = await getSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  await supabase.rpc("ensure_current_user_household");
  const { data: profile } = await supabase.from("profiles").select("display_name, household_id").eq("id", user.id).single();
  if (!profile) redirect("/login?error=profile");
  const access = await getHouseholdAccess(supabase);
  if (!access.canAccess) redirect("/pricing?required=family_access");

  const [{ data: household }, { data: subscription }, { data: settings }, { data: invites }, { data: members }] = await Promise.all([
    supabase.from("households").select("name").eq("id", profile.household_id).single(),
    supabase.from("household_billing_access").select("plan_id, status, current_period_end, cancel_at_period_end, stripe_customer_id, monitor_started_at, provider, billing_user_id").eq("household_id", profile.household_id).maybeSingle(),
    supabase.from("household_settings").select("adult_count, child_count, shopping_day, allergies, breakfast_choices").eq("household_id", profile.household_id).maybeSingle(),
    supabase.from("household_invites").select("id, invite_token, expires_at, accepted_at, accepted_by").eq("household_id", profile.household_id).eq("created_by", user.id).is("revoked_at", null).or(`accepted_at.not.is.null,expires_at.gt.${new Date().toISOString()}`).order("created_at", { ascending: false }),
    supabase.from("profiles").select("id, display_name, created_at").eq("household_id", profile.household_id).order("created_at", { ascending: true }),
  ]);
  const paid = access.hasPaidPlan;
  const planName = billingPlans.find((plan) => plan.id === access.planId)?.name ?? "有料プラン";
  const canManageSubscription = !subscription?.billing_user_id || subscription.billing_user_id === user.id;
  const hasStripeCustomer = Boolean(subscription?.stripe_customer_id);
  const isMonitorTrial = paid && Boolean(subscription?.monitor_started_at) && !hasStripeCustomer;
  const familySize = normalizeFamilySize(settings ? { adultCount: settings.adult_count, childCount: settings.child_count } : null);
  const shoppingDay = normalizeShoppingDay(settings?.shopping_day ?? defaultShoppingDay);
  const allergies = normalizeAllergies(settings?.allergies);
  const selectedAllergies = new Set(allergies);
  const customAllergies = getCustomAllergies(allergies);
  const breakfastState = await getBreakfastVersions();
  const pendingInvites = invites?.filter((invite) => !invite.accepted_at) ?? [];
  const createdInviteToken = normalizeInviteToken(params.invite);

  return (
    <main id="account-top" className="mx-auto min-h-dvh w-full max-w-[560px] scroll-mt-4 px-4 pb-16 pt-5">
      <ScrollToAccountTop saveId={params.save} />
      <Link href="/app" className="mb-5 inline-flex min-h-11 items-center gap-2 text-sm text-kondate-muted transition-colors hover:text-kondate-ink"><ArrowLeft size={18} aria-hidden="true" />今日画面へ</Link>
      <div className="mb-6 border-b border-kondate-line pb-5"><h1 className="font-mincho text-[26px] font-bold">家族と契約の設定</h1></div>

      {params.error ? <p role="alert" className="mb-4 rounded border border-kondate-alert/30 bg-kondate-alertSoft p-3 text-sm text-kondate-alert">{errorMessages[params.error] ?? errorMessages.update}</p> : null}
      {params.success ? <p role="status" className="mb-4 rounded border border-kondate-done/30 bg-kondate-doneSoft p-3 text-sm">{successMessages[params.success] ?? successMessages.updated}</p> : null}
      {user.is_anonymous ? <p className="mb-4 rounded border border-kondate-line bg-white p-3 text-sm leading-6">この端末から家族として参加しています。機種変更・ブラウザのデータ削除・ログアウト後は、新しい招待リンクが必要です。表示名を変えると、家族が誰の端末か見分けやすくなります。</p> : null}

      <section className="rounded border border-kondate-line bg-white p-5">
        <h2 className="font-semibold">基本情報</h2>
        <form action={updateAccount} className="mt-4 space-y-4">
          <label className="block text-sm font-semibold">表示名 <span className="text-xs text-kondate-muted">（必須）</span><input name="displayName" required defaultValue={profile.display_name} autoComplete="name" className="mt-2 min-h-12 w-full rounded-lg border border-kondate-line bg-white px-3.5 text-base font-normal outline-none transition-colors focus:border-kondate-accent focus:ring-2 focus:ring-kondate-accent/15" /></label>
          <label className="block text-sm font-semibold">家族グループ名 <span className="text-xs text-kondate-muted">（必須）</span><input name="householdName" required defaultValue={household?.name ?? "わが家"} className="mt-2 min-h-12 w-full rounded-lg border border-kondate-line bg-white px-3.5 text-base font-normal outline-none transition-colors focus:border-kondate-accent focus:ring-2 focus:ring-kondate-accent/15" /></label>
          {!user.is_anonymous ? <label className="block text-sm font-semibold">メールアドレス<input value={user.email ?? ""} readOnly className="mt-2 min-h-12 w-full rounded border border-kondate-line bg-kondate-bg px-3 text-base text-kondate-muted" /></label> : null}
          <fieldset className="border-t border-kondate-line pt-5"><legend className="flex items-center gap-2 px-1 font-semibold">家族の人数</legend><div className="mt-4 grid grid-cols-2 gap-3"><label className="text-sm font-semibold">大人<input name="adultCount" type="number" inputMode="numeric" min="1" max="10" required defaultValue={familySize.adultCount} className="mt-2 min-h-12 w-full rounded-lg border border-kondate-line bg-white px-3.5 text-base font-normal outline-none transition-colors focus:border-kondate-accent focus:ring-2 focus:ring-kondate-accent/15" /></label><label className="text-sm font-semibold">子ども<input name="childCount" type="number" inputMode="numeric" min="0" max="10" required defaultValue={familySize.childCount} className="mt-2 min-h-12 w-full rounded-lg border border-kondate-line bg-white px-3.5 text-base font-normal outline-none transition-colors focus:border-kondate-accent focus:ring-2 focus:ring-kondate-accent/15" /></label></div><p className="mt-3 text-xs leading-6 text-kondate-muted">{formatServingLabel(familySize)}。子どもは大人の0.6人前として献立と買い物を調整します。</p></fieldset>
          <label id="shopping-day" className="block border-t border-kondate-line pt-5 text-sm font-semibold"><span className="flex items-center gap-2">まとめ買いの曜日</span><select name="shoppingDay" defaultValue={shoppingDay} className="mt-3 min-h-12 w-full rounded-lg border border-kondate-line bg-white px-3.5 text-base font-normal outline-none transition-colors focus:border-kondate-accent focus:ring-2 focus:ring-kondate-accent/15">{shoppingWeekdays.map((weekday, index) => <option key={weekday} value={index}>{weekday}曜日</option>)}</select></label>
          <p className="mt-2 text-xs text-kondate-muted">週間献立と「7日間」の買い物リストは、この曜日から始まります。</p>
          <fieldset className="border-t border-kondate-line pt-5">
            <legend className="flex items-center gap-2 px-1 font-semibold">アレルギー・避けたい食材</legend>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {commonAllergens.map((allergen) => <label key={allergen} className="flex min-h-11 items-center gap-2 rounded-lg border border-kondate-line bg-white px-3 text-sm"><input type="checkbox" name="allergies" value={allergen} defaultChecked={selectedAllergies.has(allergen)} className="size-4 accent-kondate-accent" />{allergen}</label>)}
            </div>
            <label className="mt-4 block text-sm font-semibold">その他の食材<textarea name="customAllergies" defaultValue={customAllergies.join("\n")} maxLength={500} rows={3} placeholder="例：キウイ、山芋、青魚" className="mt-2 w-full rounded-lg border border-kondate-line bg-white px-3.5 py-3 text-base font-normal leading-7 outline-none transition-colors focus:border-kondate-accent focus:ring-2 focus:ring-kondate-accent/15" /></label>
            <p className="mt-3 text-xs leading-6 text-kondate-muted">献立候補との照合に使います。自動判定は補助機能のため、原材料表示は必ず確認してください。</p>
          </fieldset>
          <Button type="submit" fullWidth><Save size={18} aria-hidden="true" />変更を保存</Button>
        </form>
      </section>

      <BreakfastSettings initialVersion={breakfastState.versions.at(-1)} loadError={breakfastState.error} />

      <section className="mt-4 rounded border border-kondate-line bg-white p-5">
        <div className="flex items-start justify-between gap-3"><div><p className="flex items-center gap-2 font-semibold">契約プラン</p><p className="mt-1 text-sm text-kondate-muted">{isMonitorTrial ? "家族プランの無料モニター" : paid ? `${planName}を利用中` : "無料プラン"}</p></div><span className="shrink-0 rounded-sm border border-kondate-line px-2 py-0.5 text-xs text-kondate-muted">{isMonitorTrial ? "モニター" : paid ? "有効" : "無料"}</span></div>
        {!paid && access.trialExpiresAt ? <FreeTrialNotice expiresAt={access.trialExpiresAt} expired={!access.trialActive} /> : null}
        {user.is_anonymous || !canManageSubscription ? <p className="mt-4 text-sm text-kondate-muted">契約の管理は、契約した家族に確認してください。</p> : paid ? subscription?.provider === "apple" ? <p className="mt-4 text-sm text-kondate-muted">Appleで購入したプランです。iPhoneアプリの設定から契約を管理できます。</p> : hasStripeCustomer ? <div className="mt-4"><PortalButton /></div> : <p className="mt-4 rounded bg-kondate-bg p-3 text-sm leading-6 text-kondate-muted">{isMonitorTrial ? `14日間は家族プランの全機能を無料で利用できます。${subscription?.current_period_end ? `終了予定: ${new Date(subscription.current_period_end).toLocaleDateString("ja-JP")}` : ""} 終了後は自動課金されず、無料プランへ戻ります。` : "運営者用PROのため、料金は発生していません。"}</p> : <Link href="/pricing" className={buttonClass({ variant: "secondary", className: "mt-4 w-full border-kondate-accent text-kondate-accent hover:border-kondate-accentDark hover:text-kondate-accentDark" })}>個人・家族プランを見る</Link>}
      </section>

      <section className="mt-4 rounded border border-kondate-line bg-white p-5">
        <div className="flex items-start justify-between gap-3"><p className="font-semibold">家族共有</p><span className="shrink-0 rounded-sm border border-kondate-line px-2 py-0.5 text-xs text-kondate-muted">家族プラン</span></div>
        <p className="mt-2 text-sm leading-6 text-kondate-muted">招待された家族は、登録なしで参加できます。招待リンクは7日間有効・1人につき1つです。参加後は、家族プランまたは30日間の無料体験中に献立・買い物・設定を共有できます。</p>
        <div className="mt-4 rounded border border-kondate-line bg-kondate-bg p-3">
          <p className="text-xs font-semibold text-kondate-muted">参加済みメンバー</p>
          <div className="mt-3 space-y-2">
            {(members?.length ? members : [{ id: user.id, display_name: profile.display_name, created_at: "" }]).map((member) => (
              <div key={member.id} className="flex min-h-11 flex-wrap items-center justify-between gap-3 rounded bg-white px-3 py-2">
                <span className="truncate text-sm text-kondate-ink">{member.display_name}{member.id === user.id ? "（あなた）" : ""}</span>
                <span className="shrink-0 text-xs text-kondate-muted">{member.created_at ? `${new Date(member.created_at).toLocaleDateString("ja-JP")} 参加` : "参加中"}</span>
                {member.id !== user.id && invites?.find((invite) => invite.accepted_by === member.id) ? <RevokeInviteButton inviteId={invites.find((invite) => invite.accepted_by === member.id)!.id} memberName={member.display_name} /> : null}
              </div>
            ))}
          </div>
        </div>
        {pendingInvites.length ? <div className="mt-4 space-y-2">{pendingInvites.map((invite) => <div key={invite.invite_token} className="rounded border border-kondate-line p-3">{invite.invite_token === createdInviteToken ? <p className="mb-2 text-xs font-semibold text-kondate-muted">作成した招待リンク</p> : null}<InviteLinkField url={buildInviteUrl(invite.invite_token)} /><p className="mt-1 text-xs text-kondate-muted">期限: {new Date(invite.expires_at).toLocaleDateString("ja-JP")}</p><RevokeInviteButton inviteId={invite.id} /></div>)}</div> : null}
        {user.is_anonymous ? <p className="mt-4 text-sm text-kondate-muted">ほかの家族を招待するときは、招待してくれた家族にリンクの発行をお願いしてください。</p> : access.canShare ? <form action={createFamilyInvite} className="mt-4"><Button type="submit" variant="ink" fullWidth><Link2 size={18} aria-hidden="true" />招待リンクを作成</Button></form> : <Link href="/pricing?required=family_sharing" className={buttonClass({ variant: "ink", className: "mt-4 w-full" })}><CreditCard size={18} aria-hidden="true" />家族プランで招待する</Link>}
      </section>

      <section className="mt-4 rounded border border-kondate-line bg-white p-5">
        <div><p className="flex items-center gap-2 font-semibold">アプリへのご意見</p><p className="mt-1 text-sm leading-6 text-kondate-muted">不具合や改善してほしいことを運営へ送れます。</p></div>
        {params.feedback === "thanks" ? <p role="status" className="mt-4 rounded bg-kondate-doneSoft p-3 text-sm">ご意見を受け付けました。ありがとうございます。</p> : null}
        {params.feedback === "error" ? <p role="alert" className="mt-4 rounded bg-kondate-alertSoft p-3 text-sm text-kondate-alert">送信できませんでした。内容を確認してもう一度お試しください。</p> : null}
        <form action={submitAppFeedback} className="mt-4 space-y-4"><label className="block text-sm font-semibold">種類<select name="category" defaultValue="improvement" className="mt-2 min-h-12 w-full rounded-lg border border-kondate-line bg-white px-3.5 text-base font-normal outline-none transition-colors focus:border-kondate-accent focus:ring-2 focus:ring-kondate-accent/15"><option value="bug">不具合</option><option value="improvement">改善してほしい</option><option value="praise">良かった</option></select></label><label className="block text-sm font-semibold">内容 <span className="text-xs text-kondate-muted">（必須）</span><textarea name="message" required maxLength={2000} rows={5} className="mt-2 w-full rounded-lg border border-kondate-line bg-white p-3.5 text-base font-normal outline-none transition-colors focus:border-kondate-accent focus:ring-2 focus:ring-kondate-accent/15" placeholder="気づいたことをご記入ください" /></label><Button type="submit" variant="ink" fullWidth><Send size={18} aria-hidden="true" />フィードバックを送る</Button></form>
      </section>

      <section className="mt-8 border-t border-kondate-line pt-5">
        <Link href="/account/delete" className="mb-5 inline-block text-sm text-kondate-alert underline">アカウントを削除する</Link>
        <form action={signOut}><Button type="submit" variant="secondary" fullWidth><LogOut size={18} aria-hidden="true" />ログアウト</Button></form>
      </section>
    </main>
  );
}
