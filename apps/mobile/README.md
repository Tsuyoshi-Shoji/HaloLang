# HaloLang モバイルアプリ

## 初回起動フロー

```powershell
flutter run
```

通常の `lib\main.dart` は、スプラッシュ → チュートリアル4ページ → 規約同意 → 外部AI処理への回答 → 初期設定 → ホームを表示する。
完了状態は端末へ保存し、再起動時は最初の未完了ステップから再開する。読み込み・保存に失敗した場合は先へ進まず、再試行を案内する。
状態管理は Bloc / Cubit、DI は get_it。表示名と設定は端末内のアプリ DB（drift）に保存し、ネットワーク送信や起動時の権限要求は行わない。

- `assets\legal\` の4言語の規約・プライバシー説明は正式版候補 `1.0.0` で、未承認・未発効。`approvedLegalVersion` は `null` のまま維持し、運営者の法務自己確認、本番の外部事業者・処理地域、問い合わせ・請求運用、ストア条件の確認後に公開を承認する。本体の release 起動は同梱版と承認版が一致しない限り、理由だけを表示し認証・購入等を開始しない。確認・承認前に正式版として公開しない。
- 利用者アカウントはない。API は匿名端末 ID と短期トークン（App Attest / Play Integrity で端末を確認して発行）で呼び出し、外部 AI によるチャット処理とストア購入の検証を行う。会話履歴はサーバーに保存せず、端末から送る。接続・利用権が未確認の状態を無料または購入済みとみなさない。通話は機能提供後、音声処理への本人同意とマイクの許可を別途必要とする。

### 端末内のデータ保存

| 保存先 | 内容 | 暗号化 | バックアップ |
|---|---|---|---|
| 会話 DB（`conversations.sqlite`） | 会話・メッセージ・フィードバック | SQLCipher。鍵は端末限定のセキュアストレージ | 対象外（Android は `noBackupFilesDir`、iOS は Application Support/no_backup に除外属性） |
| アプリ DB（`app.sqlite`） | プロフィール・設定・同意記録・学習記録 | なし（鍵の復元方式が未確定のため初版は平文） | 対象 |
| セキュアストレージ | 会話 DB の鍵、匿名端末 ID、App Attest の鍵 ID | OS の Keychain / Keystore | 対象外（Android は sharedpref を除外、iOS は this_device） |

- 会話は最終更新から90日ちょうどまでは保持し、それを超えると削除対象になる。学習記録は最終利用から180日ちょうどで表示対象外・削除対象になる。期限切れデータの削除は起動時と日付が変わった後の復帰時に行う。
- SQLCipher が使えない場合、会話 DB は開かず平文で保存しない（その起動中の会話はメモリのみ）。
- 旧版でセキュアストレージに保存していた設定・プロフィールは、初回起動時にアプリ DB へ移して旧領域から削除する。
- Android の端末 ID は Block Store（クラウドバックアップなし）に保存し、使えない場合はセキュアストレージを使う。Keychain はアンインストール後も残ることがあり、再インストールをデータ削除として扱わない。

### API 接続設定

`--dart-define=API_BASE_URL=<HTTPSのAPI接続先>` を指定したときだけ、Android / iOS で API を使う（未指定ならチャットは利用不可表示）。Android では `--dart-define=PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=<Google Cloud プロジェクト番号>` も指定する（秘密情報ではない）。iOS の App Attest は Debug で development、Release / Profile で production 環境を使う。debug ビルドで接続先が `localhost` / `127.0.0.1` / `10.0.2.2` の場合だけ、端末証明の代わりにローカル開発用の証明を送り、`--dart-define=API_LOCAL_CA_BASE64=<ローカル CA の DER の base64>` で自己署名 CA を信頼できる。release ではローカル接続先を使わない。
- iOS の「同意しない」は強制終了せず、未同意のままアプリを閉じるよう案内する。Android はアプリを閉じる。

## 通話の検証状況

配布候補では、自前の中継を経由する Qwen Realtime 通話を準備している。公開 HTTPS・WSS、端末認証、外部AI同意、通話固有の確認、マイク権限、開始許可、保留復旧の条件が必要で、未承認・未受入の間は有効化しない。商用通話と販売は停止したままとする。配布候補の確認は `android\closed-test.md` と `integration_test\closed-test.md` を参照する。

以下の端末内音声認識・合成とテキスト通話 API は、別のデバッグ検証用であり、配布候補の代替ではない。Android デバッグ検証には、承認済みの署名付きモデル一式、検証 API の設定、利用権と原価保護の設定が必要。モデルは未同梱であり、実音声や認証済み結合は未確認。詳細は `docs\architecture\016_on_device_voice_implementation.md` を参照。

### Qwen 安全性・性能検証（debug 専用）

検証用 API と Qwen 中継が準備済みの場合に限り、Qwen Realtime の入力文字起こし＋OpenAI Moderation を実機で検証できる。`API_BASE_URL` は端末トークンを発行する検証 API、`QWEN_VALIDATION_WS_URL` は `wss://localhost:<port>/v1/validation/qwen-call` のローカル中継に設定する。秘密鍵・Qwen/OpenAI API キーをアプリや `--dart-define` に含めない。

```powershell
flutter run -d "<AndroidデバイスID>" --debug `
  "--dart-define=API_BASE_URL=<検証 API の HTTPS URL>" `
  "--dart-define=API_LOCAL_CA_BASE64=<ローカル CA の DER base64>" `
  "--dart-define=ENABLE_QWEN_VALIDATION_CALLS=true" `
  "--dart-define=QWEN_VALIDATION_WS_URL=wss://localhost:8444/v1/validation/qwen-call"
```

このモードではマイクがオンの間は音声を送信し、話し終わりを Qwen が自動検出する。ミュートは送信を停止し、発話の確定操作ではない。検査合格後にだけ応答が生成・再生される。検証端末・承認済み音声に限定し、Qwen/Moderation の処理条件と費用を確認する。通常ビルドでは有効にならず、商用通話の有効化や公開承認を意味しない。

チャット・Qwen 通話の振り返りも検証する場合は、ローカル API の `LOCAL_VALIDATION_FEEDBACK_SUBJECT` と `LOCAL_VALIDATION_CALL_SUBJECT` を同じ検証用 ID に設定し、アプリのビルドに `--dart-define=ENABLE_CHAT_FEEDBACK=true` を追加する。通話では設定画面の説明に同意して有効化し、安全性検査に合格した利用者発話だけを端末メモリで一時収集する。終了後に OpenAI へ送り、結果を端末に保存する。字幕には利用者の発話を表示しない。通話中の切替は未対応のため、開始前に設定する。これは指定端末限定のローカル検証であり、商用販売を有効化しない。

ローカル API の検証用通話権限を使う場合は、さらに `LOCAL_VALIDATION_DEVICE_ID` にサーバーの `LOCAL_VALIDATION_CALL_SUBJECT` と同じ検証用 UUID v4 を指定する。debug ビルドかつローカル API・ローカル中継の組み合わせだけで有効になり、実端末 ID や購入状態は変更しない。検証通話の同意は端末内音声通話の同意と別に保存する。これは端末の真正性や商用の購入検証を代替しない。

同じローカル検証構成で `ENABLE_ALL_PLAN_VALIDATION=true` を指定すると、サーバーが検証端末を許可した場合に限り、チャット等でも Premium 相当の機能を確認できる。ローカル API 側にも `LOCAL_VALIDATION_ALL_FEATURES=true` が必要。プランの切替や実購入の検証ではなく、販売停止・商用通話無効は変わらない。ローカルサービスは同じ PC の利用者から接続される可能性があるため、共有環境では管理された検証に限る。

iOS の Swift Package 版 `permission_handler_apple` は、Flutter プロジェクトからのビルドでは `Info.plist` のマイク用途説明を検出して権限を有効にする。Xcode.app から直接ビルドする場合は自動検出できないため、Xcode の起動前に `launchctl setenv PERMISSION_HANDLER_INFO_PLIST` で `ios/Runner/Info.plist` の絶対パスを設定し、パッケージ設定を再評価する。未設定ではマイク権限が無効として扱われる場合がある。iOS 実機では未検証。

### Android 実音声の検証手順（前提未充足）

1. Android 実機またはエミュレーターと Flutter / Android SDK を準備し、SDK ライセンスは利用者本人が確認・同意する。インストール先に同じアプリ ID の既存アプリがある場合はデータを上書きしないよう事前に保護する。
2. Silero VAD、Whisper base、英中用 Kokoro、日韓用 Supertonic の実モデル・辞書・話者データについて、配布元、変換物、ライセンスと再配布権を確認する。`lib\features\calling\data\selected_sherpa_models.dart` の固定ファイル一覧と必要な補助データの整合、全言語・声の話者設定、容量、実機品質は未検証。必要に応じて実装を確定するまで配布しない。
3. 承認済みモデルを `assets\voice_models\` の対応ディレクトリに配置し、ファイルサイズ・SHA-256・言語・話者等を記載した `manifest.json` と、その元バイト列への Ed25519 署名 `manifest.sig` を同ディレクトリに用意する。署名は信頼できる管理環境で行い、秘密鍵をアプリやリポジトリに入れない。検証公開鍵は信頼済みの値をビルド担当者が指定する。配置手順と未完了事項は `docs\architecture\016_on_device_voice_implementation.md` を参照。
4. 別途承認された検証環境で API の接続先、利用権と原価保護を準備する。AWS の設定・デプロイはこの手順では行わない。暫定原価係数は商用に使わない。検証には外部 AI の処理・費用が発生し、拒否や中断でも推定枠を消費しうる。
5. `apps\mobile` から次を実行する。値は運用担当者から取得した公開設定に置き換える。`ENABLE_COMMERCIAL_CALLS` は指定しない。URL・公開鍵・プロジェクト番号は秘密情報ではないが、認証トークン、パスワード、プロバイダーキー、署名秘密鍵を `--dart-define` に渡さない。

```powershell
flutter run -d "<AndroidデバイスID>" --debug `
  "--dart-define=ENABLE_ON_DEVICE_VALIDATION_CALLS=true" `
  "--dart-define=API_BASE_URL=<HTTPSのAPI接続先>" `
  "--dart-define=PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=<プロジェクト番号>" `
  "--dart-define=VOICE_MODEL_VERIFY_PUBLIC_KEY_BASE64=<信頼済みEd25519公開鍵>" `
  "--dart-define=VOICE_MODEL_APP_BUILD=1"
```

6. 初期設定後に通話を選び、説明を確認し同意してマイクを許可する。発話・応答、割り込み、ミュート、終了、権限拒否、バックグラウンド移行を確認する。接続・認識・検査・終了に失敗した場合は通話を成功とみなさない。ログに会話・音声・認証情報を出さない。

VAD の無音待ちは暫定400ms、再生後のエコー防止期間は暫定400ms。発話途中の誤送信・自己応答による余分な生成や費用が増えないか、4言語と騒音・出力先の条件を含む実機で検証する。

Android の録音では通話向け音声入力を要求する。iOS の音声処理と Android のノイズ抑制・エコーキャンセルも要求するが、有効性は端末依存であり、テレビの声と本人の声を区別できるとは限らない。認識中に別の発話が始まっても、リセットや通話終了がなければ先の認識結果を破棄しない。

デバッグ起動時に `--dart-define=VOICE_EXPERIMENTAL_ADAPTIVE_GATE=true` を指定すると、直近の音量に応じて小さな音を抑制してから VAD に渡す。本人とテレビの話者識別ではなく、小声や語尾が失われる可能性があるため、実機で誤検出・取りこぼし・遅延を評価する検証専用設定とする。未指定時とリリースでは無効。

応答待ち中はマイク音声を認識に渡さず、遅延した発話イベントでも生成を中断しない。応答受信後に認識状態をリセットするため、待機中の発話は送信されない。ミュートや通話終了は引き続き即座に処理する。

デバッグ起動時に `--dart-define=VOICE_EXPERIMENTAL_BARGE_IN=true` を指定すると、端末のエコーキャンセルを使い、AI 音声の再生中も発話を検知して割り込める。端末のエコーキャンセルが不十分な場合は AI 音声を誤認識し、意図しないリクエストや費用が発生し得るため、指定は管理された検証時に限る。未指定時とリリースでは再生中の認識を抑止する。実機での効果・安全性は未検証。

現時点ではプレースホルダーのみのため、このコマンドだけでは通話は動作しない。検証 API・モデル・デバイスの実結合が完了するまで商用通話と販売は無効のままにする。

## 画面モック

スプラッシュからホームまでのレイアウト・背景・イラスト・フォームは通常起動版と共通化している。
モックでは操作の見た目だけを再現し、通常版では同じ表示部品へ保存処理と起動分岐を接続する。
`test\app\mock\mock_design_parity_test.dart` で画面の描画・配置の一致を確認する（規約本文、エラー、有料項目の利用権表示は実際の状態に従う）。

このディレクトリで実行する。Windows では Chrome で確認できる。

```powershell
flutter pub get
flutter gen-l10n
flutter run -d chrome -t lib\main_mock.dart
```

Android 実機・エミュレーターでは `-d chrome` を対象デバイスに置き換える。
画面モックは通常起動とは独立している。

- 上部の「画面一覧」アイコンから、スプラッシュ、チュートリアル、初期設定、ホーム、チャット、通話、設定と各詳細、振り返り、エラーを直接開ける。
- 上部の翻訳アイコンで UI 表示言語を日本語・英語・簡体字中国語・韓国語に切り替えられる。会話サンプルの学習言語とは独立している。
- 配色・レイアウトは `docs/feature` の画面イメージ、表示項目・文言は最新の画面仕様書に従う。画像に残る生年月日・職業・チャットの添付ボタンは表示しない。
- ナビゲーション、入力、選択、スイッチのみ操作できる。通信、永続保存、AI生成、認証、課金、削除、録音・撮影は行わない。
- スプラッシュは外観を確認できるよう静止表示する。画面一覧から次の画面を開く。
- 料金・通話分数、法務文書、プロフィール、会話、評価は明示されたサンプル。正式な販売条件や法務文書ではない。
- `app_zh.arb` は Flutter の生成ツールが必要とする中国語の基底ファイル。モックの簡体字表示は `zh-Hans` を使い、繁体字ロケールには英語でフォールバックする。

## Android のリリース署名

Google Play App Signing に登録したアップロード鍵を、承認済みの秘密管理からビルド環境へ渡す。デバッグビルドには設定不要。リリースビルドは設定が不足している場合や、既定のデバッグキーストアまたは `androiddebugkey` エイリアスが指定された場合に失敗する。

| 環境変数 | 値 |
|---|---|
| `HALOLANG_ANDROID_KEYSTORE` | キーストアのパス（絶対パスを推奨。相対パスは `android\` 基準） |
| `HALOLANG_ANDROID_STORE_PASSWORD` | キーストアのパスワード |
| `HALOLANG_ANDROID_KEY_ALIAS` | アップロード鍵のエイリアス |
| `HALOLANG_ANDROID_KEY_PASSWORD` | アップロード鍵のパスワード |

鍵とパスワードはコミットせず、シンボルはリポジトリ外に保管する。環境変数を設定したシェルで、`apps\mobile` から次を実行する。

```powershell
flutter build appbundle --release --obfuscate --split-debug-info="<リポジトリ外のシンボル保存先>" `
  "--dart-define=API_BASE_URL=<検証APIのHTTPS URL>" `
  "--dart-define=PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=<プロジェクト番号>"
```

Android の `preReleaseBuild` は署名と接続設定を検査する。接続設定だけを署名鍵なしで確認するには、次の例の合成値を検証環境の公開設定に置き換える。形式検査のため通信は行わない。

```powershell
$settings = 'API_BASE_URL=https://api.example.org', 'PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=123456789'
$encoded = ($settings | ForEach-Object { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_)) }) -join ','
.\android\gradlew.bat -p android :app:validateReleaseConnection "-Pdart-defines=$encoded" --offline
```

Play 配布後の端末認証には、検証 API の `GooglePlayPackageName=app.halolang.mobile`、`PlayIntegritySecretArn`、`PlayIntegrityCertDigests` を照合する。ダイジェストには Play のアプリ署名証明書を使う。アップロード鍵は AAB 提出用。実機試験では USB を外し、初回トークン取得、チャット応答、再起動後の利用を確認する。法務承認前の release は起動を制限し、Qwen 検証中継は debug 専用。

### 初回の準備（鍵の作成・AAB の作成・アップロードは、それぞれ責任者の承認後に行う）

1. アップロード鍵を作成する。保存先はリポジトリ外かつ OneDrive などの同期フォルダー外とし、鍵とパスワードを別々の安全な場所にバックアップする。
   `keytool -genkeypair -v -keystore "<リポジトリ外>\halolang-upload.jks" -alias <エイリアス> -keyalg RSA -keysize 2048 -validity 10000`
2. Play Console でアプリを作成するときに Play App Signing を使う（Google がアプリ署名鍵を管理し、上記はアップロード鍵として使う）。アップロード鍵を紛失・漏洩した場合は、Play Console から再設定を依頼する。
3. AAB を作る前に、次を確認する。
   - リリース版は `currentLegalVersion` と `approvedLegalVersion`（`lib\features\terms\domain\legal_documents.dart`）が一致しないと、法務未承認の画面だけを表示する。法務文書の承認後に `approvedLegalVersion` を設定する。
   - `pubspec.yaml` の `version`（`+` の後ろが versionCode）を、アップロードのたびに増やす。
   - 有効にする機能の `--dart-define`（`API_BASE_URL`、`ENABLE_STORE_BILLING`、`ENABLE_PRIVACY_REQUESTS`、`ENABLE_CHAT_FEEDBACK`、`CONTACT_FORM_URL` など）を、テスト範囲の決定に合わせて決める。検証用の設定（`ENABLE_QWEN_VALIDATION_CALLS`、`ENABLE_ALL_PLAN_VALIDATION`、`ENABLE_ON_DEVICE_VALIDATION_CALLS`、`API_LOCAL_CA_BASE64`）はデバッグビルドでのみ有効になる。
4. 作成した AAB を `bundletool` などで確認する（applicationId `app.halolang.mobile`、versionCode、署名がアップロード鍵であること、統合 Manifest の権限）。
5. リポジトリが OneDrive 配下にあると、`build\` 内のファイルがロックされてビルドが失敗することがある。その場合は `android\gradlew.bat --stop` の後に該当フォルダーを削除して再実行する。

## 確認コマンド

```powershell
dart format .
flutter analyze
flutter test
flutter test integration_test\startup_flow_test.dart -d <device-id>  # iOS / Android 実機またはエミュレーター
flutter test integration_test\call_audio_device_test.dart -d <device-id>  # マイク権限が必要
flutter build web -t lib\main_mock.dart
```

初回設定の統合テストは専用のセキュアストレージ領域を使い、終了時にその領域だけを削除する。音声の統合テストはマイク入力を受信して破棄し、合成音を再生する。音声を保存・外部送信しない。

**Android 実機に既存アプリがある場合、同じアプリ ID で統合テストを実行しない。** Flutter はテスト終了時にアプリをアンインストールし、データも消えることがある。隔離コピーでは `applicationId` だけでなく Flutter が参照する `namespace` も別の ID に変更し、既存の `MainActivity` は完全修飾名で指定する。APK のパッケージ名と実機の既存アプリ ID を確認し、`--no-uninstall` も指定する。
