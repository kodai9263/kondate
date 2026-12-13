# きょうのごはん

家庭向け献立管理アプリの初期実装です。詳細仕様は [kondate-requirements.md](/Users/yabekoudai/Documents/家庭向け献立管理アプリ/kondate-requirements.md)、引き継ぎは [HANDOFF.md](/Users/yabekoudai/Documents/家庭向け献立管理アプリ/HANDOFF.md) を正とします。

## 開発コマンド

```bash
npm install
npm run dev
npm run typecheck
npm run test
```

## ドメイン用語

- `menu_templates`: 28日分の公式ローテーション献立
- `template_entries`: テンプレート内の「day_index + meal_type + recipe」
- `plan_entries`: 実カレンダーへ展開された献立
- `recipe_steps`: 朝の仕込み・夜の手順・朝食タスク
- `task_states`: チェック済み状態。行があることが完了を意味する
- `shopping_items`: 週単位の買い物リスト。`source='manual'` は再生成でも保持する

## 現在の範囲

- ZIP同梱の公式データをUIとシード変換の原本として配置
- モバイルファーストの今日/献立/買い物の静的プレビュー
- Supabase DDL/RLS/RPC/ビューの初期マイグレーション
- 人数換算、日曜始まりのテンプレ展開、静的買い物リスト生成の純関数
- 栄養値、主なたんぱく源、調理時間、重複を考慮した月間献立生成
- 日ごとの献立固定と、固定日以外の再生成
- マイメニュー、栄養目安、料理写真の家庭単位保存
- 期限付き招待リンクによる家族グループ参加

Supabase Authのログイン・新規登録・パスワード再設定と、登録時の家族グループ自動作成を実装済みです。公開環境では、Supabaseの認証URLとVercelの環境変数を公開URLに合わせて設定します。

## 画面構成

- `/`: 販売用LP
- `/signup`, `/login`: 新規登録・ログイン
- `/forgot-password`, `/reset-password`: パスワード再設定
- `/app`: ログイン後の献立アプリ
- `/app/planner`: 栄養バランス付き月間献立
- `/app/recipes`, `/app/recipes/new`: メニュー一覧と登録
- `/demo/planner`: 登録前に試せる月間献立デモ
- `/account`: プロフィール、家族グループ、契約管理
- `/pricing`: 無料体験・個人プラン・家族プランの比較と申込み
- `/terms`, `/privacy`, `/legal`: 利用規約、プライバシーポリシー、特定商取引法に基づく表記

## 課金設計

Web課金は Stripe Checkout + Customer Portal、iPhoneはAppleの定期購入を使います。契約状態と購入者を保持し、`get_household_access()` で本人の利用・家族共有・無料体験を分けて判定します。

- 無料体験: 新規登録から30日間、カード不要。期間中は家族共有も可能。終了後に本人が申し込むまで課金しない
- 個人プラン: 月300円・年3,000円。本人の献立・買い物・複数端末同期
- 家族プラン: 月480円・年4,800円。1契約で家族共有
- 登録不要の端末内利用は無料・期限なし。既存の14日体験は元の期限を維持

必要な環境変数は [.env.example](.env.example)、公開前の設定と確認事項は[料金変更の記録](docs/individual-plans-thirty-day-trial-2026-12-13.md)を参照してください。

### Stripe連携の流れ

1. Stripe Dashboardで月額/年額のPriceを作成
2. `STRIPE_PRICE_INDIVIDUAL_MONTHLY` / `STRIPE_PRICE_INDIVIDUAL_YEARLY` と `STRIPE_PRICE_FAMILY_MONTHLY` / `STRIPE_PRICE_FAMILY_YEARLY` にPrice IDを設定
3. `/api/billing/checkout` でCheckout Sessionを作成
4. `/api/stripe/webhook` で `checkout.session.completed` と `customer.subscription.*` を受信
5. `/api/billing/portal` からCustomer Portalへ遷移

本番公開、商品作成、Webhook endpoint登録は外部操作なので、実行前に明示確認が必要です。

### 有料機能の切り方

DBの `get_household_access()` と同じ権限を `src/lib/billing/entitlements.ts` で表示用の機能フラグへ変換します。個人契約の有効状態だけで家族共有を開放しません。主な機能キーは次のとおりです。

- `family_sharing`
- `shopping_sync`
- `persisted_task_checks`
- `seasonal_templates`
- `child_feedback`

## 登録メールとフィードバック通知

登録確認メールはSupabase Auth、フィードバック通知はWebサーバーから送信します。専用Gmailを使う場合は、アカウント作成・本人確認・2段階認証を所有者が完了し、用途ごとにアプリパスワードを作成します。通常のGoogleパスワードやアプリパスワードをソース・チャット・ログへ記載しないでください。

### Supabaseの登録メール

Authentication → Emails → SMTP Settingsで、送信元とUsernameを既存の専用Gmail `kyounogohan2@gmail.com`、Sender nameを「きょうのごはん」、Hostを `smtp.gmail.com`、Portを `465` にします。Passwordには所有者がSupabase専用のアプリパスワードを直接入力します。送信元の準備が完了するまでは現在の設定を維持します。

接続後、Confirm sign upの件名を「【きょうのごはん】メールアドレスの確認をお願いします」、本文を `supabase/templates/confirmation.html` に設定します。Site URLは本番の `https://kondate-bay.vercel.app` を使います。メールのリンク先は `/auth/confirm` で、ページを開いただけでは認証せず、本人の確認ボタン操作で認証します。

本文は「きょうのごはんへようこそ。」から始まり、確認ボタン、確認後にアプリへ戻ってログインする案内、心当たりがない場合の案内に絞っています。ローカルのテンプレートやWebサーバーの更新だけでは、Supabaseが配信するメールは変わりません。管理画面への保存後、承認されたテスト宛先で受信とリンクの動作まで確認します。

### フィードバック通知

Vercelに次を設定して再デプロイします。Gmailのアプリパスワードは、Supabase用とは別に作成して `FEEDBACK_SMTP_PASSWORD` に保存します。

| 設定 | 値 |
| --- | --- |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | 取得済みの専用Gmail。公開の問い合わせ先と通知の宛先に使用 |
| `FEEDBACK_EMAIL_PROVIDER` | `smtp` |
| `FEEDBACK_SMTP_HOST` | `smtp.gmail.com` |
| `FEEDBACK_SMTP_PORT` | `465` |
| `FEEDBACK_SMTP_USER` | 同じ専用Gmail |
| `FEEDBACK_SMTP_PASSWORD` | フィードバック送信用のアプリパスワード。サーバーのSecretとして保存 |
| `FEEDBACK_SMTP_FROM` | 空欄なら `FEEDBACK_SMTP_USER` と同じ |

設定を切り替える前に、所有者が承認した宛先へ登録メール・フィードバックの各テストを行い、受信箱で件名・本文・リンク動作を確認します。メールが届いたことはSMTPの受付成功だけでは判定しません。Gmailには送信上限があるため、利用者が増えた場合は専用の配信サービスへ移行します。

フィードバック本文はメール送信前に `app_feedback` に保存されます。送信失敗でも保存内容を失わず、結果不明の場合も自動再送や別サービスへの切り替えはしません。SMTPを使わない場合は `FEEDBACK_EMAIL_PROVIDER=resend`（または未設定）で従来のResend設定を使用します。

参考: [SupabaseのSMTP設定](https://supabase.com/docs/guides/auth/auth-smtp)、[Googleのアプリパスワード](https://support.google.com/accounts/answer/185833?hl=ja)、[Gmailの送信上限](https://support.google.com/mail/answer/22839?hl=ja)。
