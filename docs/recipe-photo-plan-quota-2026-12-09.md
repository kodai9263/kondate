# 写真取り込みのプラン別回数

## 仕様
- 無料・無料体験・失効した契約：認証済みアカウントごと累計3回。
- 有効な月払い・年払い家族プラン：家族全体で日本時間の暦月30回。毎月1日0時リセット。
- 有料契約はDBのStripe/Apple統合ビューで確認。家族作成者としてのアクセス権限は購入の証明に使わない。
- 下書きの読み取り成功時に1回消費。保存するかどうかは回数に影響しない。
- 解析失敗、レシピなし、タイムアウト、サーバーが検知した中止は予約を返却する。
- 予約は最大2分。異常終了・返却DB障害でも期限切れ予約は集計しない。成功の確定に失敗した場合は下書きを返さず補償する。
- 無料枠と有料枠は別集計。解約後の無料枠は残っていた分のみ。再加入しても同じ家族の当月利用は維持する。
- 旧仕様は成功失敗を分けていないため遡って消費させない。新仕様開始時点で無料3回から開始する。
- 画像や抽出本文は回数台帳に保存しない。台帳とRPCはservice_roleのみ、RLS有効、security invoker。

## 費用保護
全体50送信/日の既存上限と、環境変数による停止・期限を維持する。運営側でAPIコストが発生しうる失敗は全体送信数に残すが、利用者の3回/30回からは除外する。新たなAPI課金設定は行わない。

## 反映手順と注意
1. 本番変更の承認後、新migrationを適用する。旧予約RPCは迂回防止のため拒否に切り替わり、Web反映まで短時間読み取りが停止する。
2. 新Web/APIを配信する。DBが未反映なら外部APIを呼ばず利用不可で閉じる。
3. 新しいiPhoneビルドで回数説明・新エラー表示を含めて検証し提出する。既に審査提出した1.0.4(20)のバイナリにはこの画面変更は含まれない。
4. App Storeの説明と審査メモに初回3回・家族月30回・失敗非消費を反映する。
5. 旧iPhoneでもサーバー側の制限は適用されるが、新しい上限エラーは一般的なエラー表示になる。

本変更はローカル実装。DB本番適用、Web本番配信、iPhone再提出、API有料利用の設定変更は含まない。

## 検証
- `npm test -- tests/recipePhotoImportApi.test.ts tests/recipePhotoClient.test.ts tests/recipePhotoExtraction.test.ts tests/recipePhotoConsent.test.tsx tests/mobilePhotoQuotaAuth.test.ts tests/billingPlans.test.ts`
- `bash scripts/test-recipe-photo-plan-quota-db.sh`：使い捨てローカルPostgreSQL、実際の契約ビューとmigration、無料/有料境界、権限、失敗、予約期限、月初、同時実行。
- 型チェック、lint、Web・モバイルビルド。
- 実API・本番DB・実機での新しい回数制限は未検証。

## 実行結果
- 関連6ファイル132テスト成功。
- ローカルPostgreSQLの11分類の検証成功（ログ `/private/tmp/kondate-photo-import-db.w1RVRY`）。
- 型チェック・lint成功。モバイルWebアセットのビルド成功。
- 当初は共有依存関係のNext.js 16.4.1が指定16.4.6と不一致だった。ユーザー承認後、共有リンクを一時保管しWeb・mobileそれぞれ専用node_modulesへ `npm ci --no-audit --no-fund` で指定版を導入。package.json/lockfileは変更せず、実インストールとの不一致0件を確認。
- Next.js 16.4.6、Vitest 4.1.12で再確認。関連132テスト・型チェック・lint・Web本番ビルド・モバイルWebアセットビルドが成功。前回のNext.js SecurityFatalErrorは解消。
- 審査提出済みiPhone版・本番サーバーは変更していない。

## 依存関係の監査（指定版導入後）
- `npm audit --omit=dev` はWeb・mobileとも指摘0件。
- 開発依存を含む監査ではWeb2件（critical 1 / low 1）、mobile9件（critical 1 / high 3 / moderate 5）の指摘。
- Webはcross-spawnとminimatch。mobileはCapacitor CLI、cross-spawn、glob、minimatch、source-map-js、tar、uuid、vite、xcode。指定版への統一という今回の範囲を超えるバージョン更新は行っていない。開発・ビルド用でも別途対応が必要。
- 監査記録は `/private/tmp/kondate-quota-{web,mobile}-{runtime-,}audit.json`。監査指摘0件は未知の脆弱性やネイティブ依存全体の安全性を保証するものではない。
- Viteの将来の設定形式に関する警告と、モバイルビルド時の共有コンポーネントのuse client指示に関する警告は残るが、ビルドは成功。
