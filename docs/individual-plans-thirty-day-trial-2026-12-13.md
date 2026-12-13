# 個人プランと30日無料体験

## 確定した料金・利用条件

| プラン | 月払い | 年払い | 利用者 |
| --- | --- | --- | --- |
| 個人 | 300円 | 3,000円 | 購入者本人。本人の複数端末で同期可能 |
| 家族 | 480円 | 4,800円 | 同じ家族グループのメンバー |

- 新規登録の無料体験は30日間（720時間）。カード登録不要で、終了後に本人が有料プランを申し込む。無料体験だけでは自動課金しない。
- 無料体験中は家族共有も利用できる。新規購入は体験終了後に可能。既存購入の復元は体験中でも可能。
- 既存の14日体験は元の終了日時・共有範囲を維持し、再開・延長しない。ログイン後の案内は実際の終了日時を表示する。
- 家族への招待参加は招待元の利用期限を引き継ぐ。招待解除や設定変更で新たな30日間を付与しない。
- 端末だけで使う登録不要の無料モードは継続。
- 写真取り込みは無料体験中は累計3回。有料は個人・家族とも月30回で、家族プランは家族全体の回数。プランを変更しても使用回数は引き継ぐ。
- 既存の有料契約の料金・更新日は変更しない。

## 実装

`src/lib/billing/plans.ts` に個人の月額・年額を追加。WebとiPhoneで料金・現在のプラン・無料体験終了日時を案内する。未設定の商品を参考価格だけで購入可能にはしない。

DBの `get_household_access()` をWeb/API共通の権限情報として使用する。購入済み状態、本人の利用、家族共有、無料体験、新規購入可否を分ける。個人の利用者は購入情報由来の `billing_user_id` に固定し、プロフィールの作成順から購入者を推測しない。

APIの表示制限に加え、RLS・作り方編集などのRPC・Realtime配信も制限する。体験終了後に個人プランを選んだ場合も保存済みデータは削除せず、招待メンバーのアクセスを停止する。

Stripeの契約変更は現在のPriceからプランを判定する。古いmetadataの家族プラン名だけで利用権を付与しない。申し込み再送には同一キーを付ける。Webhookは最新状態を取得し、DBの同期世代で古い並行処理による上書きを防ぐ。

既存Stripe契約の購入者情報が未登録の場合は、メール確認済みのアカウント・Stripe Customerのメール・契約の世帯を照合してから契約管理を開く。確認に成功した場合だけ `metadata.user_id` を追加する。価格・更新日を変更しない。移行用の `STRIPE_LEGACY_OWNER_VERIFICATION_ENABLED` は既定OFF。本番の設定と対象契約の購入者を確認した場合だけ有効化する。新規購入には最初から購入者のmetadataを付ける。

## 公開準備の状況

2026年12月13日、PR #116をmainへ統合し、DBマイグレーションと対応サーバーの本番反映を完了した。Web公開とApple商品の販売・新iPhoneアプリの公開は別であり、iOS側の審査・販売準備は継続している。

| 設定先 | 商品・設定 | 状況 |
| --- | --- | --- |
| Stripe Live | 個人商品 `prod_VnjYoHehtWFnCo` | 登録済み。Stripe側の無料トライアルなし |
| Stripe Live | 個人月額 `price_1Um85DGhDAJWiDJhwEFv1KCD` | JPY 300／月、登録済み |
| Stripe Live | 個人年額 `price_1Um87YGhDAJWiDJhsP7pePjX` | JPY 3,000／年、登録済み |
| Vercel Production | `STRIPE_PRICE_INDIVIDUAL_MONTHLY` / `STRIPE_PRICE_INDIVIDUAL_YEARLY` | 上記IDを保存し、PR #116の本番デプロイへ反映済み |
| Stripe Live | 家族月額 `price_1U7sFsGhDAJWiDJhUnQJMY0u` | JPY 480／月を確認、変更なし |
| Stripe Live | 家族年額 `price_1U7sHgGhDAJWiDJhcku8KCs5` | JPY 4,800／年を確認、変更なし |
| Vercel Production | 既存の家族Price環境変数 | Secretの値は読み出せないため、既存設定をそのまま保持 |
| App Store Connect | `app.kyounogohan.mobile.individual.monthly` / `.yearly` | 日本300円／月・3,000円／年を登録済み（Apple ID 6846665474 / 6846666713）。審査・販売開始は未完了 |
| App Store Connect | iOS 1.0.6 (22) | 17:27 JSTアップロード成功。審査提出・公開は未完了 |

家族のStripe商品は `prod_V88WWhebIxqwAB`。管理画面で上記家族2価格の有効契約は各0件、本番DBにもStripe契約ID付きの行は0件だった。外部StripeとDBの完全な突合を実施したという意味ではない。

本番Supabaseの公開Auth設定を読み取り、`mailer_autoconfirm=false`（現在メール確認必須）を確認した。ただし現在の設定だけでは過去のアカウントのメール所有確認を証明できない。対象となる既存Stripe契約が現DBにないため、legacy owner移行フラグはOFFを維持する。

Appleの個人商品は既存の同一サブスクリプショングループへ追加し、家族を上位、個人を下位として設定する。App Store Connectで価格候補・グループ・レベルの実設定を確認する。無料体験はアプリ側で付与するため、Apple/Stripe側の自動課金付き無料トライアルは追加しない。

StripeのCustomer Portalは既定設定 `bpc_1U7sTqGhDAJWiDJh2cxgUkEs` を使う。現在はプラン切替・数量変更・外部ログインリンクがOFF、解約は期間終了時、決済方法と顧客情報の更新はON。ユーザーの確定した方針は「今回は新規申し込みのみ公開し、契約途中の切替はOFFを維持する」。今回この設定は変更していないため、Webの契約途中で個人・家族・月払い・年払いを切り替える機能は公開されない。新規申し込みと既存契約の管理は区別する。切替を公開する場合は、変更時期・日割り・対象商品について別途確認し、現在のPriceと購入者metadataをサーバーが確認できる状態にする。

## 反映順序と旧iPhoneとの互換

1. DBマイグレーション `20261213000000`、`20261213001000` を順に適用済み。本番の履歴versionはそれぞれ `20261213091319`、`20261213091336`。適用後の既存データ保全・ACL・読み取り検証が成功した。
2. 対応サーバーをmainの `c28781560f90be3a143ae6f0036e715f75797a1f` で反映済み。Vercel本番デプロイ `F2cMYp6SbtXBxnc4spjnuw9GzETV` の成功を確認し、公開ページ・未認証APIの無課金スモークが成功した。
3. 新iPhoneアプリと個人商品の審査・販売準備を整える。Appleの個人商品は旧アプリの取得・復元対象にないため、新アプリより先に販売を開始しない。

旧iPhone版は購入直前のAPIの `active` だけで購入を止める。このため `GET /api/mobile/v1/billing/apple` では、旧版に限り無料体験中も `active=true` を返してApple購入の開始を抑止する。新版は `X-Kondate-Billing-Version: 2` を送り、実際の購入済み状態と `canPurchase` を別々に受け取る。CORSもこのヘッダーを許可する。

互換応答は購入前GETだけに限定し、アカウント画面・退会確認・購入復元POSTは実際の契約状態を維持する。旧版で購入を試すと既存の「家族プランをすでに利用中」という文言が出るため、無料体験の案内は新アプリで確認する。個人販売開始後は、旧サーバーへの巻戻しで契約・共有判定を崩さないよう注意する。

## 検証と残る確認

テストは本番DBや実課金に接続せず、モックおよび一時Postgresで実施した。

| 検証 | 最終結果 |
| --- | --- |
| `npm test`（PR #116） | 122ファイル・1,535件成功 |
| Web案内文の追補 | 料金表示・Checkout関連13件、対象lint、差分チェック成功 |
| `npm run lint` | エラー0。既存のUIプレビューのナビゲーション警告1件 |
| Web型検査 | 互換対応後の `tsc --noEmit --incremental false` 成功 |
| `npm run build` | 最終互換変更後は空き容量約691MiBのためローカル再実行を省略。PR #116のVercel Previewとmainの本番デプロイが成功 |
| モバイルTypeScript・Vite配布ビルド | 成功（追加の依存導入なし） |
| 新規の個人・家族権限SQL | 全migration適用、68件成功 |
| Stripe同期世代SQL | 全migration適用、21件成功 |
| 既存DBの回帰 | 無料体験、Apple、家族招待と同時参加、退会、レシピ本文保護が成功 |
| iOS | 1.0.6 (22) Release archive・署名検証・App Store Connectアップロード成功 |
| `git diff --check` | 成功 |

DB検証ログは `/private/tmp/kondate-individual-plans.t8gmc9/assertions.log` と `/private/tmp/kondate-stripe-sync.YuTVfS/assertions.log`。モバイルビルド出力は `/private/tmp/kondate-individual-mobile-build-20261213-1607`。

未確認事項：認証済みのテストアカウントによる本番操作、Apple商品の審査・販売状態、Sandboxでの購入・復元・個人と家族の切替、実機の操作、複数端末・複数ストアから同時に異なるプランへ申し込むケース。Stripe Portalの契約途中切替は今回OFFを維持する。実際に契約する前に必要な確認を完了する。

Stripeでは、別の既知契約が記録されている場合、失効済みの別契約通知から購入者を置き換えない。新契約の作成・有効期間中の通知をすべて取り逃がし、終了後に初めて通知が来た場合は、Stripeの契約履歴と購入者を個別に照合する必要がある。同期世代の競合は200で捨てず500を返し、Stripeからの再送で最新状態を再取得する。

iOSは固定済みの既存キャッシュを使ってビルドし、追加の依存取得なしでRelease archiveとアップロードを完了した。`Package.resolved` は変更なし。詳細・成果物・ログは [iOSリリース準備記録](individual-plans-ios-release-2026-12-13.md) を参照する。アップロード成功と審査承認・公開は別に確認する。

本番の未認証・無課金スモークは27項目すべて成功。`/pricing`・`/legal`・`/terms` の4価格、`/pricing`・トップページの30日、カード不要と体験終了だけでは課金しない案内、Apple課金・退会確認・Checkout・Portalの未認証401、無効Stripe署名400、Version 2ヘッダーのCORS許可を確認した。証跡は `/private/tmp/kondate-billing-production-smoke-0hsw7lss/report.json`（公開HTML・テキスト・summaryも同じフォルダ）。認証・購入・有効Webhook・実取引は実行していない。

今後の認証付き確認では、承認済みテスト世帯の720時間体験・家族共有、無料体験中のCheckout拒否、既存契約の閲覧・復元・退会確認を対象とする。実購入・プラン変更・返金はStripeテスト環境またはApple Sandboxで確認し、本番で支払を確定しない。

PR #116をmainへマージ済み。契約途中切替が可能に見えるWeb案内文は、追補ブランチ `codex/billing-portal-copy-20261213` で「契約内容の確認」へ修正した。契約管理権限がない家族には契約者への確認を案内し、新iPhoneアプリのコード・ビルド22は変更しない。
