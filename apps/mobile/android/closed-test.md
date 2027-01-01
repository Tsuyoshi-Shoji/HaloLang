# Android クローズドテストの配布前確認

## 署名なしの検査

`apps/mobile/android` で次を実行する。接続試験は合成値で行い、外部APIに問い合わせない。

```powershell
.\gradlew.bat --offline :app:testReleaseConnection :app:auditDebugManifest
```

配布APIには端末から到達できるHTTPSのDNS名を指定する。IPアドレス直接指定、localhost、開発用CA、検証通話の設定は拒否する。DNS解決と実機からの到達性は別途確認する。

| 照合項目 | アプリ | 検証API側・記録先 |
|---|---|---|
| パッケージ | `app.halolang.mobile` | `GooglePlayPackageName` |
| 認証 | `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` | 同じプロジェクトのサービスアカウントを参照する `PlayIntegritySecretArn` |
| 証明書 | Playアプリ署名証明書のSHA-256 | `PlayIntegrityCertDigests`。アップロード鍵とデバッグ鍵は使用しない |
| 入口 | `lib/main.dart`、`app.halolang.mobile.MainActivity` | 統合ManifestのMAINとLAUNCHER |

## 12月28日の配布候補の確認票

クローズドテスト用AABは通話の有無にかかわらず、下記の指定を通常のビルド引数に追加する。通話なしで指定を省略すると通常版として検査されるため、候補のビルド記録で必ず確認する。

```powershell
--dart-define=CLOSED_TEST_BUILD=true --dart-define=ENABLE_STORE_BILLING=false --dart-define=ENABLE_PRIVACY_REQUESTS=false
```

- [ ] 3・4でCloudのプロジェクト番号、Play Integrity API有効化、Play Consoleのリンク先、専用サービスアカウントの権限を照合する。署名証明書のSHA-256はPlayアプリ署名用を使用。鍵更新時は対象端末に実際に配信される証明書を確認する。管理画面の各項目は未確認。
- [ ] 4・6でパッケージと認証対象を照合し、Play導入版で成功、証明書不一致・期限切れ・通信不能で保護対象への送信拒否を確認。トークンは記録しない。
- [ ] 5へ渡すdebug比較元はversionCode 1。INTERNET、ACCESS_NETWORK_STATE、CHANGE_NETWORK_STATE、MODIFY_AUDIO_SETTINGS、RECORD_AUDIO、BLUETOOTH（API 30まで）、WAKE_LOCK、BILLING、アプリ固有のDYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION。広告ID権限なし。BILLING権限の存在だけで課金有効とは判断しない。
- [ ] releaseで開発用CAがなく、公開先がMainActivityとDUMP権限付きProfileInstallReceiverの許可範囲内であることを確認。旧方式・クラウド・端末移行でsharedpref除外、6と会話DB・保留記録・鍵の復元挙動を確認する。
- [ ] 課金SDKを無効にした候補では購入・変更・復元のストア呼び出しがないことを確認する。販売停止中の本人復元の成功・失敗と管理リンクは模擬ストアで別途検証する。

## 個別承認後の手順

1. [モバイルのビルド手順](../README.md)に従い法務承認版、接続設定、署名設定を確認する。署名・AAB作成の承認後にビルドし、`auditReleaseManifest` の出力をdebugと比較する。権限、公開先、バックアップ対象の変更は申告担当へ渡す。特に録音、Bluetooth、課金、広告IDの有無を照合する。
2. `Get-FileHash -Algorithm SHA256 -LiteralPath <AABのパス>` の結果、versionCode、環境、法務版を記録する。鍵や認証情報は記録しない。
3. Play操作の承認後、事前確認用の対象者・トラック・候補版を照合する。新規導入と旧版からの更新を別々に確認し、USBを外して初回認証、再起動、同意拒否、対象機能、販売停止時の購入・変更不可、復元、管理画面への遷移を確認する。実購入は行わない。
4. 障害時は担当者が対象機能を停止し、既存端末からの送信・課金処理が止まることを確認する。別途配布と招待を停止し、障害窓口を案内する。旧版の再配布で端末が戻ると想定せず、修正版は大きいversionCodeで作成し、再承認後に更新とデータ保持を確認してから段階的に再開する。
