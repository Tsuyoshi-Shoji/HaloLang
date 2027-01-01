# HaloLang チャット API

> **アカウントレス移行の途中段階**：HaloLang はアカウント・ログインを持たない構成へ移行中である。Cognito・アカウント削除・サーバー側の会話履歴 API・アプリ内問い合わせ API は撤去済みで、API は匿名端末認証（後述）で利用者を区別する。ただし、サーバー側の会話文脈の保存・振り返り・学習記録はまだ DynamoDB に残っており、**ステージ 2 で端末内保存へ移して撤去する予定**のため、最終仕様として扱わない。本書の SAM テンプレートと手順は暫定であり、インフラは後続ステージで CDK に置き換える。問い合わせはログイン不要の公開 API として後続ステージで作り直す（[019 問い合わせ・個人情報請求の受付設計](../../docs/architecture/019_contact-api-design.md)）。OpenAI Realtime / WebRTC を前提とする旧記述も残るため、これらを現行の商用方針や本番設定の根拠にしない。目標構成は[015 システム構成設計](../../docs/architecture/015_system-architecture.md)、原価保護は[018 原価保護・機能停止スイッチ設計](../../docs/architecture/018_cost-guard-design.md)、決定事項は[ストア掲載・開示ワークシート](../../docs/plans/store-listing-disclosures.md)、Go/No-Goは[リリース判定チェックリスト](../../docs/plans/release-readiness.md)を参照する。ローカル開発手順を含め、本番利用前に各項目を現行設計と照合する。

この API は学習用テキストチャットを提供します。履歴と現在のメッセージを生成前に、モデル応答全体を SSE 送信前にモデレーションします。ローカルは会話本文を永続保存しません。商用経路は現時点では匿名端末ごとに会話の直近文脈を DynamoDB に保存します（ステージ 2 で撤去予定）。

<a id="validation-package"></a>

## 東京の検証APIの配備前検査

Windowsのリポジトリ直下で `npm run api:build` が成功した後に `node services/api/scripts/check-validation-deployment.mjs halolang-validation` を実行する。引数は認証済みAWSプロファイル名。省略時はローカル梱包のみ。既存の検証用SSO設定にあるアカウント番号を照合し、端末認証・冪等性・OpenAI・Play Integrityの4件について現在のバージョンを確認する。秘密値は取得しない。未登録時は終了コード1。値の形式や権限の正しさは別途確認する。

出力は `services/api/build/validation/api.zip`。SAMの6ハンドラーと設定3ファイルを梱包し、ZIPとローカルテンプレートのSHA-256を表示する。S3への送信、テンプレートのCodeUri置換、変更セットの作成・実行は行わない。

## ローカル HTTPS 動作確認

1. 有効期間 30 日のローカル証明書を生成します。

   ```powershell
   .\services\api\scripts\setup-local-https.ps1
   ```

   パスワード保護された秘密鍵と公開 CA 証明書は `%LOCALAPPDATA%\HaloLang\local-api` に保存され、リポジトリには書き込みません。証明書の期限が切れたらスクリプトを再実行してください。

2. 固定応答を返すローカル mock API を起動します。

   ```powershell
   . "$env:LOCALAPPDATA\HaloLang\local-api\local-api-env.ps1"
   npm run api:dev
   ```

   mock provider は外部 AI API を呼び出さず、利用者の入力に依存しない応答を返します。`OPENAI_API_KEY` が環境に残っていても、mock モードでは通話中継を起動しません。Lambda runtime では mock provider を起動できません。

3. Android 端末では USB デバッグを有効にして、次を実行します。

   ```powershell
   adb reverse tcp:8443 tcp:8443
   Set-Location apps\mobile
   $localCa = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:LOCALAPPDATA\HaloLang\local-api\local-dev-ca.cer"))
   flutter run -d <device-id> --dart-define=CHAT_API_BASE_URL=https://localhost:8443 --dart-define="CHAT_API_LOCAL_CA_BASE64=$localCa"
   ```

   `adb` が PATH にない場合は Android SDK の `platform-tools\adb.exe` を使ってください。指定するのは公開 CA 証明書であり、秘密鍵や API キーを渡してはいけません。Flutter の通信はこの CA で `localhost` の証明書を検証します。ローカル認証と開発 CA 信頼設定は Flutter debug ビルド限定です。release ビルドでは通常のシステム証明書検証を使います。

4. `AI_PROVIDER_MODE=openai` と `OPENAI_API_KEY` を指定しても、現行の共通API runtimeはZDRの確認機構が未受入のため実送信を拒否し、ローカルのRealtime中継も無効です。通信未注入の `OpenAiClient` や旧検証通話の新規開始も拒否しますが、既存通話の停止要求は維持します。テスト用の明示的な通信注入と独自の組立てはこの拒否を迂回し得るため、実サービスへの使用は承認しないでください。API キーをアプリ、`--dart-define`、またはコミット対象ファイルに含めないでください。`store: false` だけでは Zero Data Retention は保証されません。対象Project・Endpoint・モデルの保持、学習利用、地域、契約条件を確認し、責任者の判断と送信前ゲートの受入まで実送信を保留します。

   開発用の OpenAI 通話 WebSocket 中継は旧方式のローカル検証専用です。v0.4 の Qwen 音声中継とは異なり、商用公開や Qwen の検証には使えません。

ローカル接続は Free プラン相当の組み合わせ（日本語・英語、daily、男性の声）のみを許可します。ストア購入・利用権 API は商用接続専用です。

ローカル（`CHAT_ENV=local`、Lambda 外）でも、チャット等の API には匿名端末アクセストークンが必要です。端末の登録情報とチャレンジはメモリ上の `MemoryDeviceRepository` に置き、プロセス終了で消えます。端末証明は `POST /v1/device/tokens` に `platform: "local"` と `attestation: "local-development"` を送る開発用検証器だけを使い、App Attest・Play Integrity は呼び出しません。`DEVICE_TOKEN_SECRET` を設定しなければ開発専用の固定鍵で署名します。この開発用検証器は Lambda では有効になりません。

ローカルで Qwen 通話を確認する場合に限り、`LOCAL_VALIDATION_CALL_SUBJECT` に検証用 UUID v4 を設定すると、認証済みの同一 ID だけに `/v1/validation/call-access` が許可を返します。アプリ側の `LOCAL_VALIDATION_DEVICE_ID` と中継の `VALIDATION_SUBJECT` を一致させ、API と中継には同一のランダムな `DEVICE_TOKEN_SECRET` を設定してください。これはローカル開発用の端末証明であり、実機の真正性や購入状態の検証ではありません。共有端末では他のローカル利用者を信頼できる場合にのみ使い、検証後はプロセスを終了してください。商用環境ではこの設定を受け付けません。

さらに `LOCAL_VALIDATION_ALL_FEATURES=true` を設定すると、同一の検証用 ID に限り、有料向けのチャット設定と職業別場面をローカルで許可します。端末 ID が未設定の場合や商用環境では起動できません。実購入やプラン切替の代替ではありません。

ローカルで振り返りを検証する場合は、別途 `LOCAL_VALIDATION_FEEDBACK_SUBJECT` に検証用 UUID v4 を設定します。通話振り返りはさらに `LOCAL_VALIDATION_CALL_SUBJECT` と同一の認証済み端末にのみ許可します。生成はチャットと通話を合わせて最大10回／日で、AI 利用料金が発生します。上限はローカルプロセスの再起動でリセットされます。商用環境ではこの設定を受け付けません。

## Qwen Realtime 接続 PoC

`services\api\scripts\qwen-poc.ts` は、検証専用の Qwen workspace に合成音声を1ターン送る独立した CLI です。**現在はZDRの確認機構が未受入のため接続関数が固定拒否し、以下の手順では送信できません。** 既存の通話 API・Flutter に接続せず、サーバーは公開しません。Qwen の入力文字起こしを OpenAI Moderation で検査し、合格時だけ応答生成を要求します。応答テキストも OpenAI Moderation で検査しますが、音声は検査結果にかかわらず破棄し、再生・保存・表示しません。**安全性検査付き通話、音声中継、日次利用枠の実装ではなく、本番利用できません。**

実行すると外部 API の料金が発生する場合があります。検証環境・リージョン・保持条件・権限を確認し、承認された合成音声だけを使用してください。実ユーザーの音声や会話を送らないでください。`QWEN_POC_PCM_PATH` は WAV ではなくヘッダーなしの mono、16kHz、signed 16-bit little-endian PCM、10秒以内の検証ファイルです。声は [Qwen 公式一覧](https://www.alibabacloud.com/help/en/model-studio/omni-voice-list)から対象モデルで使えるものを指定します。

```powershell
$env:QWEN_POC_WORKSPACE = '<検証用 workspace ID>'
$env:QWEN_POC_REGION = 'ap-southeast-1'
$env:QWEN_POC_VOICE = 'Tina'
$env:QWEN_POC_PCM_PATH = '<合成音声の PCM ファイル>'
$env:QWEN_POC_LANGUAGE = 'en'
$env:QWEN_POC_CONFIRM_SYNTHETIC = 'yes'
$env:QWEN_POC_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host '検証用 API キー' -AsSecureString)).Password
$env:OPENAI_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'OpenAI 検証用 API キー' -AsSecureString)).Password
npx tsx services\api\scripts\qwen-poc.ts
Remove-Item Env:\QWEN_POC_API_KEY
Remove-Item Env:\OPENAI_API_KEY
```

キーはサーバー側の環境変数に限定し、リポジトリ・Flutter・コマンド履歴に記載しません。検証終了後は環境変数を消去します。`QWEN_POC_LANGUAGE` は `ja` / `en` / `zh-Hans` / `ko` のいずれかです。結果には入力文字起こし時間、入力Moderation時間、発話確定から安全性検査後の初回応答音声までの時間、出力Moderation時間、音声バイト数と usage を表示します。文字起こし・会話本文・音声は表示・保存しません。実行結果は単発値であり、性能・安全性・採算の合格証明ではありません。4言語の十分な標本で遅延分布を計測し、ストア・請求・中継・検査費用を含めて別途評価してください。通信失敗時は自動再送しません。

## Qwen 検証通話中継（検証ユーザー限定・PC 上）

**現在は接続を固定拒否します。** PoCとこの中継の共通接続関数は、ワークスペースがZDR有効でも非対応モデルは通常保持となり得るため、対象モデル・文字起こし・機能の確認機構が受け入れられるまで接続しません。下記は再開後の参考手順であり、環境変数による解除手段ではありません。

配布用サーバーの `createDistributionServer` も同じ理由で待受構築を拒否します。下位の中継や待受への直接注入は模擬試験用の構成能力であり、固定拒否の証明ではありません。実事業者の依存を注入した独自構成は利用しないでください。

`services\api\scripts\qwen-validation-relay.ts` は、検証スタックの検証端末（`ValidationUnlimitedChatSubject` に設定した匿名端末 ID）だけが、debug アプリから Qwen と通話できるようにする中継です。`127.0.0.1` の HTTPS/WSS（`/v1/validation/qwen-call`）で待ち受け、実機とは USB の `adb reverse` で接続します。**商用の通話基盤（ECS/TLS・利用枠・課金連携）の代わりではなく、本番利用・公開には使えません。**

- 端末は匿名端末アクセストークン（後述の `POST /v1/device/tokens` で取得）を `call.start` で送ります。中継は検証スタック（`halolang-validation-api`）の `DeviceTokenSecretArn` の鍵で署名・発行者・対象・期限を検証し、検証ユーザー以外を `CALL_NOT_AUTHORIZED` で拒否します。同時通話は1件までです。
- Qwen のサーバー VAD で話し終わりを検出します。自動応答生成は無効化し、設定が確認できない場合は接続を拒否します。Qwen の入力文字起こしを OpenAI Moderation で検査し、合格するまで `response.create` を送りません。ミュートは送信停止と未確定音声の破棄だけを行います。
- AI 応答音声全体を一時保持し、Qwen の応答テキストを OpenAI Moderation で検査します。合格した応答だけを一つの `call.response` として端末へ送るため、未承認音声を先行再生しません。入力・出力どちらの検査失敗・タイムアウトでも通話を停止し、未承認音声を解放しません。
- `qwen_validation_input_timing` と `qwen_validation_response_timing` に、文字起こし、入力/出力Moderation、発話確定から初回音声・解放までの時間など数値だけを記録し、`%LOCALAPPDATA%\HaloLang\local-api\qwen-validation-relay.log` に追記します。会話本文・音声・token は保存・ログ出力しません。
- 監視記録先は必須です。書込み失敗時は上流停止・未送信音声の破棄を行い、そのプロセス内で新規通話を拒否します。これは永続的な停止証跡やプロセス再起動後の手動復旧承認を実装するものではなく、配布前の運用受入が別途必要です。
- 上限は通話10分、無操作90秒、応答60件です。実機検証は承認されたテスト音声に限定し、外部処理条件と費用を確認してください。これは性能・安全性・法務の商用合格を意味しません。

起動（`setup-local-https.ps1` 実施済み、AWS プロファイル `halolang-validation`、Secrets Manager の `halolang-call-debugkey` に Qwen キーが必要）：

```powershell
.\services\api\scripts\start-qwen-validation-relay.ps1 -Workspace <Qwen workspace ID> -DeviceSerial <adb のシリアル>
```

スクリプトの実行は、検証端末の音声を Qwen へ送り、文字起こしと応答テキストを OpenAI Moderation で検査することの明示確認を兼ねます。秘密情報はこのプロセスの環境変数にだけ置き、終了時に削除します。アプリは debug ビルドで `ENABLE_QWEN_VALIDATION_CALLS=true` と `QWEN_VALIDATION_WS_URL=wss://localhost:8444/v1/validation/qwen-call` を指定し、`API_BASE_URL` は検証用トークンを発行する検証 API に設定します。TLS CA の設定・起動手順は `apps\mobile\README.md` を参照してください。

## 匿名端末認証

HaloLang はアカウントを持たず、アプリが生成した端末 ID（UUID v4）を利用者の区別に使います。API Gateway にはオーソライザーを置かず、Lambda（`src/handlers/device-api.ts`、`src/security/device-token.ts`）がチャレンジ・端末証明・アクセストークンを検証します。

| API | 動作 |
|---|---|
| `POST /v1/device/challenges` | 認証不要。本文は `{}`。32バイトの base64url `challenge` と `expiresAt`（UNIX 秒）を `200` で返す。有効期間は300秒で1回限り。送信元 IP ごとに1分30回まで |
| `POST /v1/device/tokens` | 認証不要。本文は `deviceId`（UUID v4）、`challenge`、`platform`（`ios` / `android` / `local`）と、プラットフォームごとの証明（下記）。成功すると `200` で `accessToken` と `expiresAt` を返す。送信元 IP ごとに1分30回、端末 ID ごとに1分10回まで |

- **iOS（App Attest）**：初回は `keyId` と `attestation`、2回目以降は `keyId` と `assertion` を送ります。client data hash は `SHA-256("<challenge>.<deviceId>")` です。サーバーが鍵を知らない場合は `401 ATTESTATION_REQUIRED` を返すので、アプリは鍵を作り直して `attestation` からやり直します。検証済みの公開鍵とカウンターは `DEVICE#<deviceId>` / `DEVICE` 項目に保存し、最終利用から90日の TTL を設定します。
- **Android（Play Integrity）**：標準ではなくクラシックリクエストで `integrityToken` を取得して送ります。nonce は `SHA-256("<challenge>.<deviceId>")` の base64url（パディングなし）です。サーバーは Google の `decodeIntegrityToken` で復号し、nonce・パッケージ名・5分以内の発行時刻・`PLAY_RECOGNIZED`・`MEETS_DEVICE_INTEGRITY`（設定時は証明書ダイジェストも）を確認します。
- **local**：`CHAT_ENV=local` のローカルサーバーだけで有効です（「ローカル HTTPS 動作確認」を参照）。
- チャレンジはハッシュ化して `DEVICE_CHALLENGE#<SHA-256>` / `CHALLENGE` 項目に保存し、使用時に削除します。期限切れ・使用済み・証明の不一致は `401 ATTESTATION_FAILED`、本文の形式違反は `400 VALIDATION_ERROR`、回数超過は `429 RATE_LIMITED` です。

`accessToken` は HS256 の JWT（発行者 `halolang-api`、対象 `halolang-app`、主体は端末 ID）で、有効期間は15分です。サーバー側での失効リストはなく、期限まで有効です。`/v1/device/*` と `/health` 以外の API には `Authorization: Bearer <accessToken>` を付けます。トークンがない・無効・期限切れの場合は `401 UNAUTHENTICATED` を返し、アプリはトークンを1回だけ取り直して再送します。DynamoDB 上の利用者キーは `device:<端末 ID>`（例：`OWNER#device:<端末 ID>`、`SESSION#device:<端末 ID>`）です。運用で利用を止める端末は `BLOCKED_DEVICE#<端末 ID の SHA-256>` / `DEVICE` 項目で判定し、対象 API は `403` を返します。

本番 Lambda の環境変数（SAM が設定します。値をリポジトリやアプリに含めないでください）：

| 環境変数 | 内容 |
|---|---|
| `DEVICE_TOKEN_SECRET` | 必須。アクセストークンの署名鍵。32バイト以上のランダム値を Secrets Manager に置く |
| `APPLE_APP_ID` | 任意。`<Team ID>.<Bundle ID>`。設定すると iOS の App Attest 検証を有効にする |
| `APPLE_APP_ATTEST_ENVIRONMENT` | `production`（既定）または `development`。開発署名のビルドは `development` |
| `GOOGLE_PLAY_PACKAGE_NAME` | 任意。設定すると Android の Play Integrity 検証を有効にする |
| `PLAY_INTEGRITY_SERVICE_ACCOUNT_JSON` | `GOOGLE_PLAY_PACKAGE_NAME` 設定時は必須。Play Integrity API を呼べるサービスアカウントの JSON 鍵。Secrets Manager に置く |
| `PLAY_INTEGRITY_CERT_DIGESTS` | 任意。許可するアプリ署名証明書の SHA-256 をカンマ区切りで指定。base64url、base64、64桁の16進数、コロン区切りの16進数に対応。不正な設定値は起動時に拒否 |

`APPLE_APP_ID` と `GOOGLE_PLAY_PACKAGE_NAME` のどちらも設定されていない場合、Lambda は起動時に失敗します。

### Androidクローズドテストで実AIを使う場合の確認順

1. 配布対象のアプリIDと `GooglePlayPackageName` を照合します。`PlayIntegrityCertDigests` にはPlay配布用アプリ署名証明書のSHA-256を使います。アップロード鍵やデバッグ鍵を登録しません。`PlayIntegritySecretArn` はサービスアカウントJSON、アプリの `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` は対応するプロジェクト番号です。
2. `DeviceTokenSecretArn` と `IdempotencySecretArn` には別々の鍵を、`OpenAiSecretArn` にはチャット用キーを指定します。各値はプレーンテキストです。Qwen検証中継用キーはこのSAMから参照しません。`ValidationUnlimitedChatSubject` は空欄のままにします。
3. 無料チャットの `CalibratedFreeChatCost` は既定で `disabled` です。対象モデルに対応する承認済みの「モデル名:入力1バイト当たりのマイクロ円:出力1トークン当たりのマイクロ円:固定マイクロ円」が必要です。未設定やモデル不一致では見積りできず送信を停止します。
4. [AWS移行準備と原価停止管理](../../docs/contracts/closed-test-2026-12-26.md)に沿って、環境分離・費用・復旧手順を確認し、変更セット作成と実行を別途承認します。空の原価管理表では機能が停止します。監視・通知・停止訓練後に承認した範囲のスイッチだけを変更します。
5. 実接続の承認後、Play経由の新規導入端末でチャレンジ発行、端末トークン取得、チャットのSSE完了を順に確認します。失敗した段階、HTTP状態、エラーコードだけを記録し、会話本文、音声、認証情報は記録しません。

### 配布用通話の検証構成（未承認・既定で無効）

- `EnableClosedTestCallRoutes` は承認まで false を維持します。検証スタックの無料プラン、Playアプリ署名証明書、専用の `ClosedTestPermitSecretArn` が必要です。専用シークレットは `keyId`、`privateKeyPem`（Ed25519）、`leaseMs`、`stopMarginMs` のJSONです。実値はリポジトリ、端末、中継、ログへ含めません。設定不備でAPI起動が失敗するため、切替前に隔離環境で検証します。
- 検証専用の原価管理表で `closedTestGrantKey(deviceId)` に `enabled: true` と有効期限 `expiresAtMs`（Unixミリ秒）を持つ端末だけが対象です。許可リストの更新は運用者側で行い、アプリには書き込み権を与えません。未登録・期限切れ・取消時は新規開始を拒否し、既存の停止と精算照会は維持します。
- 同じ表の `closedTestPricingKey` に承認済みの `revision`、`microyenPerMinute`、`setupMicroyen`、`budget.dayMicroyen`、`budget.monthMicroyen` を設定します。欠落時は予約を拒否します。通話の原価枠はAWS全体の請求上限ではありません。
- 中継では公開鍵の検証器と同じ検証用原価管理表、リース・停止余裕を `closedTestGuard` に渡し、返された `calls`、`verifier`、`entitlement` を使用します。開発用のPC中継は配布に使用しません。公開WSS、実上流、定期起動、メール実配送は未接続です。

1. 専用のHTTPSサーバーに `attachDistributionListener(server, maxConnections, createDependencies)` を一度だけ登録します。承認した同時接続上限と接続ごとに独立した発話検出器・上流を渡します。TLSをサーバーまで維持し、経路は `/v1/calls/qwen` の完全一致、圧縮なし、受信上限65,536バイトです。認証情報は接続後の開始イベントのみで渡します。接続元の制限と過負荷対策は入口側にも必要です。
2. HTTPSの許可発行側とWSSの検証側で、端末認証、署名検証鍵、原価管理表、利用権、停止判定を揃えます。切断後に原価未確定なら予約枠を保持します。
3. 検証環境内の監視処理から、対象予約ごとに `QwenSettlementJob.run(device, reservationId)` を呼びます。信頼済みの照会処理には予約ID・通話ID・世代番号を渡します。確定していない場合は `null`、確定時は同じ識別情報と `final: true`、マイクロ円単位の原価、必要な日別内訳を返します。端末申告や見積額を使いません。
4. `pending` は再照会、`manual` は切断証跡と月境界の手動照合、例外は監視側で失敗を記録して再試行します。照会期限は10秒です。承認した猶予後の未精算通知はメールだけを使用し、配送先で配送IDを重複排除します。精算済みでも未達の再送が完了するまで監視対象を残します。`settled` を受けてから対象を外します。
5. 異常時は通話スイッチを停止し、新規受付を閉じて既存接続の切断・精算を追跡します。変更を戻しても原価管理表、未精算予約、未達通知を削除しません。再開は原因解消、予約照合、通知到達、責任者の承認後です。

#### 12月28日 接続仕様と配備前の残件

Android端末のHTTPS要求には匿名端末のBearer認証を使い、下表のPOST本文は空オブジェクトにします。通話権限の照会は購入状態を変更しません。

| 経路 | 端末側の扱い |
|---|---|
| `GET /v1/calls/access` | `allowed: true` を確認。停止・拒否・判定不能なら開始しない |
| `POST /v1/calls/start-permits` | `callId`、`startPermit`、`expiresAtMs` を取得。接続前に端末の保留記録を作る。許可発行だけでは原価枠を確保しない |
| `/v1/calls/qwen`（WSS） | `call.start` でトークンと許可を渡す。`call.connected` まで音声を送らない。開始失敗時に同じ許可で再接続しない |
| `POST /v1/calls/{callId}/stop`、`GET /v1/calls/{callId}/status` | 同じ端末・通話IDで照合。権限取消後も使用可能。`neverStarted`、`stoppedAndSettled` 以外は保留を維持し、未確認のまま新規通話を始めない |

**検証用の通話精算**　Androidの `createGuardedQwenCall` は切断後に原価未確定または月境界保留になると、同じ取引で原価表の `COST_GUARD#QWEN_SETTLEMENT_OUTBOX` に投入待ちの記録を作ります。予約IDをソートキーとし、端末IDと版だけを保存します。切断証拠がなく停止中の予約や、導入前の既存予約は対象外です。既存分の照合が済むまで自動回収済みと扱いません。

1. `npm run api:build:settlement` で `services/api/build/settlement/index.cjs` を生成します。APIのZIPとは別の配備物で、定期起動の入口は `index.handler` です。実環境には未登録です。
1. 候補テンプレートは `npm run api:build:settlement:candidate` で定期処理と受信処理の両方を `build/settlement-candidate/` に出力し、`npm run api:check:settlement:candidate` でハンドラーとテンプレートをロード検査します。
2. 定期処理には `COST_GUARD_TABLE` と専用標準キューの `QWEN_SETTLEMENT_QUEUE_URL` を指定します。権限は当該パーティションへのQuery・DeleteItemと専用キューへのSendMessageに限定します。受領IDを確認後、同じ版の投入待ち記録だけを削除します。送信失敗時は記録を残し、次回の定期処理で再送します。送信と削除の間の中断で同じ予約が届く場合があります。
3. 消費側は `createQwenSettlementWorker(job)` を使用します。投入済みの予約はキューの再試行と隔離先で追跡します。消費側・隔離先・滞留警報を用意してから定期起動を有効にします。投入待ちに自動削除期限はありません。長期障害時の残件確認、端末IDの保持期間と削除方針を配備前に確定します。

- 本文は `deviceId` と `reservationId` のUUIDのみです。端末にはキューの権限を与えません。精算後も既存の未達通知を回収できるよう、消費側の失敗は再試行します。
- 部分失敗応答（`ReportBatchItemFailures`）を有効にし、照会・配送の各タイムアウトとDB処理時間、逐次処理件数に合わせて実行時間と可視性を設定します。失敗・手動照合・未確定は再試行し、上限を超えたら隔離キューで保持して担当者へ警報を送ります。滞留時間と隔離件数を監視し、期限切れ前に照合・再投入します。
- 月境界の保留は保存済みの重要通知を配送し、月別時間を自動配賦しません。メール配送先で配送IDを重複排除します。端末IDと予約IDを含むキューと隔離先の保持・削除期間を5と確認し、監視ログには件数のみを記録します。
- 新規変更セットの作成前に3とPlay証明書・パッケージを照合し、承認したチャット・通話だけに必要な専用シークレット参照、原価係数、停止設定、外部送信先を確認します。実AIを参照する旧レビュー版は実行しません。キュー、監視、WSS、実上流、確定原価の照会先、メール送信先は別途接続・試験が必要です。
- 費用見積りは固定費に加え、チャット入出力、通話開始回数と分数、通信量、DB読書き、監視周期、キュー再試行、通知回数、ログ保持を含めます。単価・規模が未決のため総額は未確定です。切戻し時も回収担当を残し、通話停止後の未精算・未達を照合します。

## 商用チャット API

送信先は `POST <ChatApiUrl>/v1/chat/responses` です。`Authorization: Bearer <匿名端末アクセストークン>`、`Content-Type: application/json`、`Accept: text/event-stream` を指定します。本文の `history` は空配列にし、送受信済みの会話の続きは `continuation: true` を指定します。同じ端末 ID の保存済み文脈を使い、続きの会話が期限切れなどで見つからない場合は `404` を返します。一時セッションは発行しません。

アプリの既存 WebRTC クライアントと[旧テキスト通話 API 契約](../../docs/architecture/013_call-session-api-contract.md)は検証用です。初版で予定する Premium 通話は AWS 中継経由の Qwen Realtime ですが、商用中継・利用枠・再生前安全性検査は未実装です（検証端末限定の PC 中継は上記を参照）。AWS 検証環境では `CalibratedCallCost=disabled`、`ENABLE_COMMERCIAL_CALLS=false`、`salesOpen: false` を維持し、実際の設定も確認してください。旧中継の商用化や、API キーをアプリへ設定することで代替しないでください。

サーバー側の会話履歴 API（`/v1/chat/history*`）、アカウント削除 API（`/v1/account/*`）、問い合わせ API（`/v1/contact`）、一時セッション API（`/v1/sessions/*`）は撤去済みです。後継の公開問い合わせ API（`POST /v1/public/contact`）は、受付の固定拒否（`api-runtime.ts`、SAM ルール `ContactApiReleaseBlocked`）で無効です。問い合わせ管理API（`contact-admin-lambda.ts`）も、コード上の定数で常に503を返します。以下のストア通知以外は匿名端末アクセストークンが必要です。

| API | 動作 |
|---|---|
| `POST /v1/ai-reports` | 生成が完了した同じ端末の AI 応答を `requestId` と `reason`（`harmful` / `sexual` / `hate` / `other`）のみで通報。応答が生成されてから7日以内。同じ応答への再送は重複登録しない |
| `GET /v1/billing/catalog?store=apple`（または `google`） | `FeatureSwitchTable` の `sales` が `on` の場合のみ商品 ID を返す。未設定・停止・読み取り失敗時は販売停止として返す |
| `POST /v1/billing/purchases` / `GET /v1/billing/entitlement` | 購入時の `store` と `reference` をストア API で検証して登録し、利用権照会時もストアの状態を再確認する |
| `POST /v1/billing/notifications/apple` | Apple 署名済み `signedPayload` を検証し、登録済み購入を再照会して状態を反映する。端末認証なし |
| `POST /v1/billing/notifications/google` | Google Pub/Sub push の OIDC Bearer token と RTDN ペイロードを検証し、登録済み購入を再照会して状態を反映する。端末認証なし |
| `GET` / `POST` / `DELETE /v1/feedback/{conversationId}` | 同じ端末の会話の振り返りを取得・生成・削除する。Standard 以上のみ生成可能。既存結果の取得・削除は失効後も可能（ステージ 2 で撤去予定） |
| `GET /v1/feedback/daily` / `POST /v1/feedback/daily/chat`・`/call` / `DELETE /v1/feedback/daily/{日付}/{chat\|call}` | 日次の振り返り（ステージ 2 で撤去予定） |
| `GET /v1/occupations/{occupation}/scenes` | 全プラン。職業別シナリオの場面カタログ（場面 ID・表示文言・語彙の表示用項目）を返す。プロンプト用の項目は返さない。`none`・未知の職業は `404` |
| `GET /v1/learning-records` | 全プラン（解約後も可）。同じ端末の学習記録を `lastUsedAt` の降順で返す。現在の職業設定に存在する ID だけを返す（ステージ 2 で撤去予定） |
| `DELETE /v1/learning-records/{learningLanguage}/{occupation}` / `DELETE /v1/learning-records` | 全プラン。学習記録を個別／全件削除し `204`。不正値は `400`。端末ごとに1分10回まで（ステージ 2 で撤去予定） |

上表は Lambda の実装です。現行の SAM テンプレート（`template.yaml`）の API Gateway が公開するのは、`/v1/device/*`、`/v1/chat/responses`、`/v1/calls*`、`/v1/ai-reports`、`/v1/billing/*`、`/v1/feedback/{conversationId}`、検証スタックの `/v1/validation/call-access` だけです。日次の振り返り・職業別場面・学習記録のルートは SAM には定義していません。

**職業別シナリオ**：`POST /v1/chat/responses` の本文に任意の `scenario: { "occupation": "<職業コード>", "sceneId": "<場面 ID>" }` を指定できます。`conversationMode: "business"` のチャットだけが対象で、Standard / Premium 以外は費用予約より前に `403 NOT_AVAILABLE`、`business` 以外・設定にない値は `400 VALIDATION_ERROR`、通話ターンは `403`、職業設定の未読込は `503` を返します。場面は会話の最初の送信で確定し、保存済み会話と一致しない場合は `409 CONVERSATION_SETTINGS_CONFLICT` です。`scenario` は冪等性の指紋に含めます。職業・場面・語彙は `services/api/config/ai/occupation-config.yml` で管理し、起動時に検証します。詳細は[職業別学習 設計](../../docs/architecture/017_occupation-learning-design.md)を参照してください。

**学習記録**（ステージ 2 で端末内保存へ移行予定）：場面付き会話の応答保存後に、会話テーブルの `OWNER#device:<端末 ID>` / `LEARNING#<学習言語>#<職業>` 項目へ練習場面 ID、提示・使用した語彙 ID、振り返りのヒント回数、最終利用日時を保存します。本文は保存せず、最終利用から365日の TTL を設定します。更新に失敗しても会話・振り返りは失敗させず、ログに本文・ID を出しません。学習記録の削除 API で削除します。

SAM の `OperationsTable` にある `OperationsQueue` インデックスの `AI_REPORTS` パーティションで通報の受付を確認できます。記録は30日間の TTL を持ち、本文は添付しません。公開前に担当者と閲覧権限を決めてください。

テキストチャットには全プランとも商品としての日次・固定件数枠はありません。同時生成ロックと端末・IP 単位の短時間保護は維持します。振り返り生成の設定は別です。

**無料チャットの採算保護**：端末 ID ごとに UTC 暦月で推定原価を15円まで予約します。利用者への請求でもプロバイダーの実課金額でもありません。`CalibratedFreeChatCost` の既定値 `disabled` では無料の外部 AI 処理を開始しません。校正後のみ `モデルID:入力係数:出力係数:固定分` を設定します。入力・出力係数は正整数、固定分は非負整数で、すべてマイクロ円（100万分の1円）単位です。

- 予約額 = `指示文と実際に送る履歴・今回の入力を含む JSON の UTF-8 バイト数 × 入力係数 + 512（最大出力トークン数）× 出力係数 + 固定分`。入力バイト数は課金トークン数ではありません。キャッシュ割引・推定と実使用との差額の返却は前提にしません。
- `docs/strategy/pricing-simulation.md` の入力・出力単価と為替を校正の出発点とし、現行の対象モデルの料金・為替、最大文脈、言語や文字種ごとの実測 usage、出力上限、前後の安全性検査・固定分を確認し、過小評価しない係数を切り上げて承認します。机上の1往復平均・月約12円から固定件数には換算しません。単価・モデル・プロンプト等が変われば一旦停止して再校正します。
- 料金係数の未設定・不正・モデル不一致は `503 SERVICE_UNAVAILABLE`。予約すると15円を超える場合は `429 FREE_MONTHLY_COST_LIMIT` と翌 UTC 月初までの秒数の `Retry-After` を返します。短時間保護の `429 RATE_LIMITED` とは区別し、利用者には料金や購入同意ではなく再開時期を案内します。
- 検証済み利用権を照会後、安全性検査・生成より前に、DynamoDB の同一トランザクションで要求 ID の予約印と対象月の合計を条件付き更新します。予約時点の月に一度だけ算入し、予約後の安全性拒否・中断・失敗でも戻しません。要求 ID は24時間冪等（処理済みは `409`）。利用再開後の新規送信には新しい ID を使用します。月別集計と予約印は `SESSION#device:<端末 ID>` に保存します。
- 旧日次カウンタは参照せず、既存 TTL で消去します。過去件数を推定原価に変換しません。移行月の既使用分を検証できない場合、次の UTC 月初までは無料生成を停止します。公開前に検証スタックで月境界・同時要求・冪等再送、失敗時に外部 AI を呼ばないこと、実利用時の原価監視・アラーム・停止手順を確認してください。

**会話の保持**（ステージ 2 で端末内保存へ移行し、サーバー側の保存は撤去予定）：会話本文はログに出さず、直近最大20メッセージ・12,000コードポイントを保存します。最後の会話更新から90日で生成文脈から除外し、物理削除は DynamoDB TTL の非同期処理に委ねます。読み取りや振り返り操作では期限を延長しません。保持日数は環境別に上書きできません。

既存の会話項目にも保存済み TTL と最終更新＋90日の早い方を適用し、最終更新不明の会話は文脈として使いません。新コードのデプロイだけでは既存項目の TTL は書き換わりません。Cognito 時代の `cognito:` で始まる利用者キーの項目は新しいコードから参照されないため、公開前に書き込みを停止した状態で棚卸しして削除してください。

### AWS へのデプロイ

> SAM テンプレートは暫定です。インフラは後続ステージで CDK に置き換えます。

1. OpenAI API キー、冪等性 HMAC 鍵（32バイト以上）、匿名端末トークンの署名鍵（32バイト以上。冪等性 HMAC 鍵とは別の値）を、Secrets Manager に別々のプレーンテキスト値として登録します。検証環境では `validation-identity.yaml`（スタック `halolang-validation-identity`）が冪等性 HMAC 鍵・端末トークン署名鍵・デプロイ用バケットを作成し、ARN を出力します。このスタックを更新すると旧 Cognito User Pool は削除されるため、変更差分を確認して事前承認を得てください。検証・本番は別スタック・別設定・別の鍵にします。
2. iOS を対象にする場合は Apple Developer で App Attest を有効にし、`AppleAppId`（`<Team ID>.<Bundle ID>`）を決めます。開発署名のビルドで検証する場合だけ `AppleAppAttestEnvironment=development` にします。
3. Android を対象にする場合は Google Play Console でアプリと Google Cloud プロジェクトを Play Integrity API に連携し、`decodeIntegrityToken` を呼べるサービスアカウントの JSON 鍵を Secrets Manager に登録します（`PlayIntegritySecretArn`）。必要に応じて `PlayIntegrityCertDigests` に許可する署名証明書のダイジェストを指定します。
4. API Gateway REST API のレスポンスストリーミング対応リージョンで、リポジトリルートから次を実行します。AWS 変更・課金は事前承認を得てください。`sam deploy --guided` で `OpenAiSecretArn`、`IdempotencySecretArn`、`DeviceTokenSecretArn`、`AppleAppId`・`AppleAppAttestEnvironment`、`GooglePlayPackageName`・`PlayIntegritySecretArn`・`PlayIntegrityCertDigests` を確認し、未校正の `CalibratedFreeChatCost` と `CalibratedCallCost` は `disabled` のままとします。`AppleAppId` と `GooglePlayPackageName` の少なくとも一方が必要で、`GooglePlayPackageName` を指定する場合は `PlayIntegritySecretArn` も必要です（テンプレートの Rules で検証します）。既存スタックから更新する場合は、削除された `CognitoUserPoolArn`・`CognitoClientId`・`EnableAccountDeletion` を設定から除き、アカウント削除ワーカー・履歴・削除・問い合わせのルートが削除される差分を確認してください。

```powershell
npm run api:build
sam validate --lint --template-file services\api\template.yaml
sam deploy --guided --template-file services\api\template.yaml
```

検証専用通話 API（`validation-call-template.yaml`）も Cognito を使わず、`DeviceTokenSecretArn`（チャット API と同じ鍵）で `Authorization: Bearer` の匿名端末トークンを検証します。

通話遅延の診断は既定で無効です。`halolang-validation-api` スタックで `EnableCallTimingDiagnostics=true` を指定した場合のみ、成功した通話ターンの処理区間の所要時間を CloudWatch Logs に記録します。診断項目に会話本文・音声・認証情報・利用者や通話の識別子は含めませんが、Lambda が付与するリクエスト ID などは別途ログに含まれます。ログの保持期間は14日です。計測後は `false` に戻してください。

`EnableCallLowReasoningExperiment` は既定で無効です。検証スタックで `true` を指定すると、`ValidationUnlimitedChatSubject` に一致する端末の通話に限り、同じモデルで `reasoning.effort=low` を指定します。通常のチャット、安全性検査と原価予約は変えません。採用前に応答品質・遅延・費用を検証し、終了後は `false` に戻してください。

### 配布用 Flutter の接続設定

ログインはなく、Cognito 関連の `--dart-define` は不要です。`COMMERCIAL_CHAT_API_BASE_URL` には SAM の `ChatApiUrl` 出力（ステージまで）を設定し、`/v1/chat/responses` は付けません。シークレット・トークンはビルド引数に渡しません。アプリ側のビルド設定は `apps\mobile\README.md` を参照してください。

検証環境では、両 OS の実機で端末証明（iOS は初回 attestation と2回目以降の assertion、Android は Play Integrity）によるトークン取得、期限切れ後の再取得、`401 ATTESTATION_REQUIRED` からの再証明、チャットの同意後の SSE 受信、端末ごとの利用枠の分離、通報が運用キューに届くことを確認してください。正式な法務確認は別途必要です。公開条件を満たすまでは実利用者のデータを扱わないでください。

### 課金・振り返りの公開設定

- **課金**：SAM の `StoreBillingSecretArn` に Secrets Manager の JSON を指定し、アプリに `--dart-define=ENABLE_STORE_BILLING=true` を渡します。JSON には固定の `bindingSecret`（32バイト以上）と、提供するストアの `apple` または `google` を設定します。各ストアには `appId`、`privateKey`、`products`（`standard`、`premium`）が必要です。Apple はさらに `issuer`、`keyId`、Base64 DER 形式の `rootCertificates` 配列が必要で、Production では数値の `appAppleId` も必要です。Google の通知を有効にする場合は `notificationAudience`（HTTPS の通知 URL）と `notificationServiceAccountEmail`（Pub/Sub push 用 OIDC サービスアカウント）を設定します。`sandbox`（Apple）と `allowTestPurchases`（Google）は検証環境だけで有効にします。`bindingSecret` を変更すると既存の購入照合キーが変わるため、変更してはいけません。
- **ストア通知**：Apple App Store Server Notifications V2 は `POST /v1/billing/notifications/apple` に、Google RTDN は認証付き Pub/Sub push として `POST /v1/billing/notifications/google` に送ります。Apple の署名チェーンまたは Google の OIDC JWT を検証した後、購入参照を KMS で暗号化して SQS に保存できた場合のみ `204` を返します。ワーカーは購入をストア API で再検証して状態を反映し、通知 ID を90日間保存して重複を抑止します。同じ通知の処理は180秒のリースで排他し、購入未登録・インデックス未反映・ストア障害等は失敗として再試行します。SQS の可視性タイムアウトは360秒、最大受信8回でデッドレターへ移動し、各キューの最大保持は14日です（標準キューの DLQ では元の投入時刻から計算されます）。期限内に原因を解消し、許可された管理者が SQS のメッセージ移動で元キューに戻して再処理します。通知や DLQ 本文・購入参照をログや問い合わせに添付しないでください。`notificationAudience` は API Gateway の実 URL と完全一致させます。AWS 上の実キュー・DLQ 再投入、ストアからの再送・権利反映は未受入です。
- **購入の定期照合**：毎日日本時間 0 時に匿名端末の購入記録を分割走査し、各端末の購入をストアへ再照会します。通知とは別のキューで処理し、端末 ID と走査位置は購入参照とは別の KMS 暗号化コンテキストを使って保護します。各ページの全端末を照合してから次のページに進み、最終ページまで処理した時だけ完了を記録します。失敗時・重複配信時は同じ処理を再試行するため、重複照合が発生する場合があります。失敗を繰り返したメッセージは専用 DLQ に移動し、原因修正後に元の照合キューへ戻します。完了が CloudWatch の日次評価期間で確認できない場合はアラームになります。新規作成直後や実行時間による評価境界でもアラームになる場合があり、重なった各実行の個別完了を保証するものではありません。実データ量での処理時間・費用・ストア API の制限、完了アラーム、欠落や障害復旧は公開前に検証してください。スタック変更で条件が外れた場合も、4つの SQS キューと KMS キーは保持されます。不要になったリソースは保管データを確認してから別途管理します。
- **通知失敗の監視**：課金設定時、受信・処理失敗、通知キューの15分超の遅延、DLQ、日次照合キューの遅延、ワーカーやスケジューラーの Lambda エラー、過去2日間の定期起動欠落を CloudWatch で監視し、SNS トピックに送ります。ログはストア種別・処理段階またはワーカーの失敗だけで、通知本文・購入参照・端末 ID は記録しません。**SNS 購読先の登録と受信確認、自動停止、ストア側の再送／DLQ は未整備です。** 不正な外部要求も検証失敗に含まれるため、この件数のみで販売を自動停止しません。API Gateway に到達しない障害は別途監視が必要で、失敗メトリクスにデータがないことは正常の証明ではありません。
- **チャットの利用権**：サーバーはストア検証結果からビジネスモード・女性の声・無料対象外の学習言語を認可します。有料プランには無料の月間採算保護を適用しません。購入登録は検証済み権利を保存し、Google はサーバー acknowledge が成功した後に `204` を返します。アプリはその応答後に Apple の `completePurchase` を実行します。Android の `completePurchase` は acknowledge を再実行するため、サーバー完了後は呼びません。公開前に対象 OS の購入・保留・復元・失効・返金・プラン変更を両ストアのテスト環境で確認してください。
- **購入記録の競合**：端末・ストアごとに `SUBSCRIPTION#HEAD#<store>` を設け、現在の購入参照の HMAC と更新バージョンを購入記録と同じ条件付きトランザクションで更新します。権利照会と通知処理は管理レコードがあれば現在購入だけを対象にし、置換済みの古い通知を権利へ反映しません。現在の購入記録と管理レコードの削除期限は同じトランザクションで更新します。管理レコードがない既存データは従来どおり照会し、購入登録時に作成します。複数の既存購入が競合するなど安全に判断できない場合は失敗扱いです。購入参照の棚卸し・移行は管理レコードを除外します。実データでの整合性・DynamoDB 条件と TTL・通知再処理・追加費用は未検証です。プラン変更の操作・予定表示と両ストア受入は未完了のため、有料プラン間の変更を有効にしないでください。
- **テキストの振り返り**：課金設定に加え、SAM の `FeedbackDailyLimit` に正の値を設定し、アプリに `--dart-define=ENABLE_CHAT_FEEDBACK=true` を渡します。サーバーの既定値は `0`（無効）です。アプリで同意を得て本人の保存済み発言から生成し、5軸のスコアと定型ヒント ID だけを会話と同じ項目に保存します。通話の振り返りは対象外です。
- **新規販売**：課金設定があっても `FeatureSwitchTable` の `pk=FEATURE_SWITCH` / `sk=sales` が `state: on` でなければ `/v1/billing/catalog` は販売停止として商品 ID を返しません。項目未設定・読み取り失敗・不正値は停止扱いで、購入登録も fail closed です。新規購入の登録時は同じトランザクション内でスイッチを再確認します。既存購入の復元・権利照会は継続します。管理 API は実装されていますが AWS 上の認証・監査・運用の受入と管理画面は未完了です。テーブルを直接 `on` に変更せず、ストア側でも商品を一般販売にしないでください。初版には Premium 通話を含める計画ですが、通話機能が使えない状態では販売しません。
- **購入参照の暗号化費用**：専用のローテーション有効 KMS キーは、原価予算の AWS 基盤固定費 10,000円/月に含めます。KMS の公開料金はキー1個につき月1 USD、API は月20,000件の無料枠を超えると1万件あたり0.03 USD（初回2回のキー自動ローテーションで各月1 USDの追加となる場合あり）です。これは概算であり、東京リージョンの現行料金と実際の Encrypt/Decrypt 件数を販売前に AWS Pricing Calculator で確認してください。
- **商用通話**：初版の通話方式は AWS 中継経由の Qwen Realtime です。商用中継・利用枠、認証済み結合検証、音声安全性検査、原価係数の校正、両 OS の実機受入、事業者の保持条件、法務・セキュリティ・ストア審査は未完了です。これらを検証するまで `ENABLE_COMMERCIAL_CALLS` と販売を有効化せず、配布版の通話メニュー・ルートは無効のままにします。

#### 購入検索キーの棚卸し・移行（未実環境検証）

`services\api\scripts\migrate-purchase-lookups.ts` は匿名端末の購入項目を全ページ走査します。既定の `inventory` は読み取りのみで、平文参照または検索キーがない暗号文の件数を数えます。`scanned` はテーブル全体の走査数ではなく、条件に一致した購入項目数です。棚卸しは暗号文を復号せず、既存検索キーの正当性や GSI への反映を保証しません。旧 Cognito の項目は対象外です。

実行前に対象アカウント・リージョン・テーブル・KMS キー・固定の課金設定と権限を確認し、バックアップと復旧手順を準備してください。Scan と KMS 呼び出しには料金が発生します。実環境への適用は変更内容の事前承認後に限ります。販売停止を維持し、書き込みの同時発生を防いでください。`STORE_BILLING_SECRET` は対象環境の既存値を安全な方法で実行プロセスに設定し、コマンド履歴・ログ・ファイルに値を残しません。購入参照や端末 ID は表示しません。

```powershell
$env:AWS_PROFILE = '<承認されたプロファイル>'
$env:AWS_REGION = 'ap-northeast-1'
$env:DYNAMODB_TABLE = '<対象テーブル名>'
$env:PURCHASE_DATA_KMS_KEY_ARN = '<対象の KMS キー ARN>'
Remove-Item Env:\PURCHASE_MIGRATION_MODE -ErrorAction SilentlyContinue
npx tsx services\api\scripts\migrate-purchase-lookups.ts
```

適用時のみ `PURCHASE_MIGRATION_MODE=apply` と `PURCHASE_MIGRATION_CONFIRM_TABLE` に対象テーブル名を明示して再実行します。実行権限は対象テーブルの Scan／UpdateItem と対象キーの Encrypt／Decrypt に限定してください。更新は項目ごとの条件付き処理で、競合や不正データがあれば停止します。すでに更新した項目は自動で戻りません。原因を調査した後に同じ条件で再実行でき、完了後は棚卸しを再実行して未移行がゼロであることと、GSI の反映・通知再処理を別途確認します。実行後は `STORE_BILLING_SECRET` と移行用環境変数を削除してください。

#### 販売スイッチ管理 API（未デプロイ・検証専用）

`EnableSalesAdmin=false` が既定です。`true` にすると専用 API・Lambda・管理者用 Cognito User Pool が作られ、追加の AWS 費用が発生します。デプロイは事前承認と費用・IAM 差分の確認を要します。管理 API は ID トークンの署名、発行者、クライアント、期限、`sales-admin` グループを検証します。`GET /v1/admin/sales` は状態と `revision`、`GET /v1/admin/sales/audit` は直近50件の監査を返します。`POST /v1/admin/sales` は直前に取得した状態と `revision` を `expectedState`・`expectedRevision` に指定します。理由は `incident` / `maintenance` / `recovery` / `release` のみです。変更と監査は同一トランザクションで、競合した変更は `409` として拒否します。自動停止を含む他の書き込み元も必ず新しい `revision` を発行しなければ、この競合保護は成立しません。自動停止側の実装・結合検証は未完了です。

管理者は自己登録できず、TOTP が必須です。ただし Cognito は初回サインイン時に MFA 登録前のトークンを発行する場合があります。**管理者を作成しただけでは `sales-admin` グループに追加しないでください。** TOTP 登録後にサインアウトし、TOTP による再ログインを確認してから、承認された管理者だけをグループへ追加します。初期登録・MFA 不備・グループ未所属・不正トークンの拒否を AWS 検証環境で確認し、権限変更を監査するまで利用しないでください。トークンをコマンド履歴やログに記録しないでください。

管理画面は管理者 PC 上で起動します。Cognito の SRP と TOTP を使い、資格情報はブラウザーのメモリ内だけに保持します。TOTP 初期登録後は再ログインが必要です。ローカル接続は `localhost` の HTTPS に限定します。OS とブラウザーが信頼する、その PC 専用の `localhost` 証明書（PFX）を用意し、証明書検証を無効化せずに使用します。既存のローカル開発用証明書を使う場合は CA の管理と信頼範囲を確認し、`setup-local-https.ps1` による既存ファイルの上書きに注意してください。共有 PC では他の利用者に画面や証明書の秘密鍵を見せないでください。

```powershell
$env:SALES_ADMIN_API_URL = '<承認された管理 API の https URL（末尾 /api）>'
$env:SALES_ADMIN_USER_POOL_ID = '<管理者用 User Pool ID>'
$env:SALES_ADMIN_CLIENT_ID = '<管理者用クライアント ID>'
$env:TLS_PFX_PATH = '<localhost 用 PFX の絶対パス>'
$env:TLS_PFX_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'PFX パスワード' -AsSecureString)).Password
npx tsx services\api\scripts\sales-admin-local.ts
Remove-Item Env:\TLS_PFX_PASSWORD
```

表示された URL を管理者のブラウザーで開きます。操作後はログアウトしてプロセスを終了します。画面の販売開始ボタンは商用公開の承認やストア受入を代行しません。管理画面と AWS の Cognito・TOTP・監査の結合検証は未実施です。

### 直接 WebRTC のプロバイダー検証（公開 API ではありません）

検証専用プロジェクト・予算上限を用意し、専用キーをローカル環境変数 `HALOLANG_WEBRTC_PROBE_API_KEY` に設定して、ルートで `npm run api:probe:webrtc` を実行します。本番キーは使わないでください。表示される1回限りのローカル URL は共有しません。ブラウザーでボタンを押したときだけ、固定モデルと試験文を使う1セッションを開始します。SDP はサーバー経由で交換し、メディアはブラウザーとプロバイダーで直接接続します。マイク・カメラ・音声再生は使用しません。

開始後20秒で、サーバーが [Create call](https://developers.openai.com/api/reference/resources/realtime/subresources/calls/methods/create) の `Location` で得た ID に [Hang up](https://developers.openai.com/api/reference/resources/realtime/subresources/calls/methods/hangup) を要求します。ブラウザーの終了操作なしで通話が切れたかを確認してください。**停止 API の受付、端末の切断、プロバイダーの課金停止は別の証跡**です。接続前の切断、タイムアウト、応答喪失は成功扱いにしません。停止を確認できない場合は検証プロジェクトで残存セッションと利用量を確認し、無条件に作り直さないでください。

この検証が成功しても販売は解禁されません。音声を再生しない検証は「検査が済むまで再生できず、許可された音声だけが後から再生される」ことの証明ではありません。販売前に両 OS で、正常・拒否・検査タイムアウト時の出力順序、アプリ強制終了時・枠到達時のサーバー停止と利用量精算、期限切れ後の再接続拒否を確認します。端末のミュートだけに依存する方式は採用しません。外部での安全性検証完了、製品用の認可・予約・履歴削除の実装、正式文書の承認がそろった後にのみ、別の変更として商品を公開します。
