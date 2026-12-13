# 個人・家族プラン iOS 1.0.6 (22) リリース準備

2026年12月13日 17:28 JST 時点。App Store Connect の公開版が 1.0.5 (21) であることを確認し、次版を 1.0.6 (22) とした。17:27:42 JST にアップロード成功とApple側の処理開始を確認した。

## 含む変更

- 個人月額300円・年額3,000円の商品を追加。家族月額480円・年額4,800円を維持。
- 新規登録の30日無料体験、終了日時、終了後に本人が申し込む案内を表示。
- 個人契約と家族共有の権限を分離。体験中の新規購入は非表示、購入復元は継続。
- 購入APIへ `X-Kondate-Billing-Version: 2` を送り、購入済みと体験中を分離。

## 作成と検証

- 本番用Webアセットのビルドと Capacitor iOS 同期が成功。
- 既存の Capacitor 8.5.2、KeychainSwift 21.0.0、既存2プラグインの固定キャッシュを使用。依存追加なし。
- Xcode 27.2、既存Apple Development署名で Release archive が成功。
- アーカイブ内の版番号 1.0.6 (22)、Bundle ID、個人・家族の4商品ID、課金互換ヘッダー、本番API URLを確認。
- クライアントへ埋め込まれたSupabaseキーのロールが `anon` であることを確認。キー値は記録しない。
- `codesign --verify --deep --strict --verbose=2` が成功。
- Capacitor同期が書き換えたローカル依存パスは、元の `../../../node_modules` に戻した。`Package.resolved` は変更なし。

## ローカル成果物

- アーカイブ：`/private/tmp/kondate-individual-1.0.6-build22.xcarchive`（約12MB）
- アーカイブログ：`/private/tmp/kondate-individual-release-archive-20261213.log`
- アップロードログ：`/private/tmp/kondate-individual-release-upload-20261213.log`
- 検証記録：`/private/tmp/kondate-individual-release-verification-20261213.json`
- ビルドヘルパー：`/private/tmp/kondate-individual-release-build-20261213.py`
- アプリ実行ファイルSHA256：`415ede1f64ab122cef30458e9103f9059d3c69d3a91504282f00eca46997b934`

## アップロード結果

ユーザーの本番反映指示に基づき、既存の `mobile/ios/ExportOptions-AppStore.plist` とXcode認証を使用して以下を実行した。終了コード0、`Upload succeeded`、`EXPORT SUCCEEDED`、`Uploaded package is processing` を確認。追加購入・依存導入なし。

```sh
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcodebuild \
  -exportArchive \
  -archivePath /private/tmp/kondate-individual-1.0.6-build22.xcarchive \
  -exportOptionsPlist mobile/ios/ExportOptions-AppStore.plist \
  -exportPath /private/tmp/kondate-individual-1.0.6-build22-export \
  -allowProvisioningUpdates
```

App Storeの商品設定・審査提出・公開は別作業。Apple側のビルド処理完了は管理画面で確認する必要がある。実機での新規購入・復元・プラン変更は未実施。アーカイブには既存のアイコン未割当警告とApp Intents未使用警告があるが、ビルドは成功している。
