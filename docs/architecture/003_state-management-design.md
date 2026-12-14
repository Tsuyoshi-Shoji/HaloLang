# 状態管理（Bloc）設計書（モバイルアプリ）

## 改訂履歴

| 版 | 内容 |
|----|------|
| 1.0 | 初版（暫定）。Bloc / Cubit の使い分け、グローバル状態、feature ごとの Bloc 一覧、主要 Bloc の状態遷移を定義 |
| 1.1 | 共通モデル設計への参照と会話履歴の保存方針を整理 |

## 目次

1. 方針
2. 命名・実装ルール
3. グローバル状態（app で提供）
4. feature ごとの Bloc 一覧
5. 主要 Bloc の設計
6. Bloc 間の連携
7. 設定から開く再利用画面の扱い
8. エラー処理
9. テスト方針
10. 未確定事項

関連: [アーキテクチャ方針](./001_architecture-policy.md) / [画面遷移設計書](./002_screen-transition-design.md)

## 1. 方針

- 状態管理は `flutter_bloc`。Bloc は application 層の UseCase だけを受け取り、repository・datasource を直接呼ばない（D-02）。
- 使い分け:
  - **Cubit**: 入力・表示切り替えなど、イベントの種類が少なく履歴を追う必要がない状態。
  - **Bloc**: 起動判定、チャット、通話のように、複数種のイベントが非同期に発生し、順序制御（`transformer`）やストリーム購読が必要な状態。
- 状態は `freezed` の sealed class（または `status` + データ）で表す。`copyWith` を使う場合も不正な組み合わせの状態を作れない設計にする。
- Bloc は `BuildContext`・Widget・`go_router` に依存しない。画面遷移は State の値を `BlocListener` が受けて Widget 側で行う。
- 課金状態・利用上限・権限の判定はサーバー側（[security-principles.md](../security/security-principles.md)）。Bloc が持つ判定結果は表示用のヒントに限る。
- UI 表示言語は OS の設定に従うため、状態として持たない。学習対象言語（`LearningLanguage`）のみをプロフィールの一部として扱う。

## 2. 命名・実装ルール

| 対象 | ルール | 例 |
|------|--------|----|
| Bloc / Cubit | `<Feature/対象>Bloc` / `<Feature/対象>Cubit` | `StartupBloc`, `ProfileCubit` |
| Event | 過去形または発生した事実。`<Bloc名>Event` の sealed class | `StartupRequested`, `TermsAgreed` |
| State | `<Bloc名>State`（sealed または status 付き） | `StartupState` |
| 配置 | `features/<feature>/presentation/bloc/` | |
| 提供 | 画面単位は `BlocProvider(create: getIt)`、アプリ共通は `app/` | |

- 1回限りの副作用（遷移、ダイアログ、SnackBar）は、State に「未消費のイベント」を持たせず、`BlocListener` の `listenWhen` で遷移前後の差分から判定する。
- 長時間の購読（通話の発話ストリームなど）は Bloc の `close()` で必ず解放する。
- 会話本文・個人情報・トークンをログに出さない。State の `toString` にも含めない（`freezed` の出力対象から除外するか、ログに State を丸ごと出さない）。

## 3. グローバル状態（app で提供）

アプリ全体で共有する Bloc / Cubit。`app/` の `MultiBlocProvider` で提供し、起動判定の完了後に最新化する。

| 名前 | 種別 | 保持する状態 | 主な用途 | 属する feature |
|------|------|--------------|----------|----------------|
| `StartupBloc` | Bloc | 起動ステップ（`StartupStep`）、初期化結果 | 起動時の遷移先判定、redirect ガードの根拠 | splash |
| `ProfileCubit` | Cubit | 表示名・画像・学習対象言語・会話モード | 新規チャット／通話の開始条件、設定画面の表示 | setting（091） |
| `EntitlementCubit` | Cubit | 現在のプラン（Free / スタンダード / プレミアム）、取得状態 | Free で選べない言語・モードのグレーアウト表示、プラン案内 | setting（092・095） |

- `EntitlementCubit` の値は**ヒント**であり、実際の利用可否はサーバーが判定する。サーバーが拒否した場合は Failure（プラン制限）を受け取り、SCR-092 へ誘導する。
- `ProfileCubit` と `EntitlementCubit` は複数 feature から読む共有状態のため、`core/models` の型（`LearningLanguage`, `ConversationMode`, `Plan`）を使う。Cubit 自体は setting feature に置き、他 feature は直接 import して参照してよい（D-04）。

## 4. feature ごとの Bloc 一覧

| feature | Bloc / Cubit | 種別 | 状態の概要 |
|---------|--------------|------|------------|
| splash | `StartupBloc` | Bloc | 初期化中 / 次ステップ決定 / エラー |
| tutorial | `TutorialCubit` | Cubit | 現在ページ（0〜3）、完了保存中 / 保存失敗 |
| terms | `TermsCubit` | Cubit | 文書表示、同意保存中 / 保存失敗 |
| initial_settings | `InitialSettingsBloc` | Bloc | 入力値、入力エラー、保存中 / 保存失敗 / 保存成功 |
| home | （なし。`ProfileCubit` を参照） | — | 表示のみ。カード選択時の開始処理は chat / calling の UseCase を呼ぶ画面側 Bloc で行う（§5.5） |
| chat_list | `ChatListBloc` | Bloc | フィルター（すべて / 日常 / ビジネス）、一覧、読み込み中 / エラー |
| chat | `ChatBloc` | Bloc | メッセージ一覧、AI 応答ストリーム、送信状態、エラー |
| call_list | `CallListBloc` | Bloc | フィルター、通話相手一覧、読み込み中 / エラー |
| calling | `CallBloc` | Bloc | 権限確認、接続状態、通話時間、ミュート、カメラ、スピーカー、字幕、終了確認 |
| feedback | `FeedbackBloc` | Bloc | 振り返りの生成、結果読み込み・削除、失敗 |
| setting | `SettingCubit` | Cubit | 設定画面の表示項目（プロフィール要約など） |
| setting（091） | `ProfileEditBloc` | Bloc | 編集中の値、画像選択、保存状態（保存成功時に `ProfileCubit` を更新） |
| setting（092） | `PlanListCubit` | Cubit | プラン一覧、取得状態 |
| setting（095） | `PlanDetailBloc` | Bloc | プラン詳細、購入中 / 検証中 / 復元中、結果 |
| setting（093） | なし | — | 静的表示（Bloc 不要） |
| setting（094） | `ContactCubit` | Cubit | 種別、本文、入力エラー、送信中 / 成功 / 失敗 |
| 共通（SCR-ERR） | なし | — | `StartupBloc` のエラー状態を受けて表示（Bloc 不要） |

## 5. 主要 Bloc の設計

### 5.1 StartupBloc

起動判定の順序は[スプラッシュ仕様](../feature/000_splash/000_sceeen-spec-splash.md)に従う。

| Event | 内容 |
|-------|------|
| `StartupRequested` | 起動時、または SCR-ERR の「再試行」。初期化と最初の判定を行う |
| `StartupStepCompleted` | 初回フローの各画面が完了状態を保存した後に発行する。次のステップを再判定する |

| State | 内容 |
|-------|------|
| `StartupInitializing` | 初期化中（スプラッシュ表示） |
| `StartupResolved(step)` | `StartupStep` が決定。`tutorial` / `terms` / `initialSettings` / `home` |
| `StartupFailure(failure)` | 初期化失敗。SCR-ERR（`/error`）を表示 |

- 判定は `ResolveStartupStepUseCase` に集約する。
- 起動時にマイク・カメラ・写真の権限を確認・要求しない。各機能が使用直前に OS の現在状態を確認する。
- go_router の `redirect` は `StartupResolved` の現在値だけを読み、ロジックを持たない（画面遷移設計書 §5）。

### 5.2 InitialSettingsBloc

| Event | 内容 |
|-------|------|
| `InitialSettingsStarted` | 初期値（学習対象言語は英語）を設定 |
| `NameChanged` / `LanguageChanged` / `ModeChanged` | 入力・選択 |
| `InitialSettingsSubmitted` | 入力検証 → 保存 → 完了フラグ保存 |

- Free プランでは中国語・韓国語とビジネス会話を選択不可にする。スタンダードではビジネス会話を選択不可にする。プロフィール初期化後も確認済みの契約に応じて選択肢を表示し、利用権取得失敗を Free とみなさない。確認不能時は日本語・英語と日常会話をローカル設定として保存でき、他の選択肢は確認後に利用する。`EntitlementCubit` は表示の参考とし、サーバーが AI 利用時のプラン・上限を最終判定する。
- 保存成功で `StartupStepCompleted` を `StartupBloc` に通知し、`ProfileCubit` を更新する（§6）。保存が完了するまでホームへ進まない。

### 5.3 ChatBloc

| Event | 内容 |
|-------|------|
| `ChatStarted(chatId or new)` | 既存チャットの読み込み、または新規開始（プロフィール設定済みの言語・モード） |
| `MessageSent` | ユーザー発言を送信し、AI 応答ストリームの購読を開始 |
| `ResponseChunkReceived` | ストリームの逐次受信を State に反映 |
| `ResponseCompleted` / `ResponseFailed` | 完了 / 失敗 |

- AI 応答は `Stream` で受信し、UI に逐次表示する。
- 新規開始の可否・利用上限・プラン制限はサーバー判定。拒否時は `PlanRestricted` の Failure を State に載せ、画面が SCR-092 へ誘導する。
- Failure 種別（ネットワーク / タイムアウト / レート制限 / 不適切な応答）に応じた案内を表示する。

### 5.4 CallBloc

| 状態 | 内容 |
|------|------|
| `CallPermissionChecking` | マイク権限を確認 |
| `CallPermissionDenied(permanent)` | 拒否。理由の説明と「設定を開く」を表示。通話は開始しない |
| `CallConnecting` / `CallActive` | 接続中 / 通話中（通話時間、ミュート、カメラ、スピーカー、AI 読み上げ内容と翻訳） |
| `CallEnded` | 通話終了。任意フィードバックの終了後フローを経て通話元へ戻る |
| `CallFailure` | 接続・認識・翻訳・通信の失敗 |

| Event | 内容 |
|-------|------|
| `CallStarted(partner or random)` | 初回利用時のみ説明・同意 → 権限確認 → 接続 |
| `MuteToggled` / `SpeakerToggled` | 切り替え |
| `CameraPreviewRequested` / `CameraPreviewStopped` | 任意の端末内プレビューの権限確認・開始 / 停止 |
| `SubtitleSettingsChanged` / `FeedbackSettingsChanged` | 字幕・翻訳と任意の振り返りを切り替え |
| `UtteranceReceived` | AI 応答の字幕と必要な翻訳を更新。利用者の発話テキストは表示状態に載せず、振り返り用の一時入力とは分離する |
| `EndRequested` | 通話終了ボタン。確認なしで終了 |
| `BackRequested` / `EndConfirmed` / `EndCancelled` | 戻る操作 → 確認ダイアログ → 「終了する」「続ける」 |

- 音声データ本体は `core/speech`・`core/media` の通信層で処理し、Bloc は通話状態・権限・字幕・エラーなどの UI 状態のみ持つ（tech-stack §10.3）。
- カメラ拒否は通話失敗とせず、プレビューを OFF のまま通話を継続する。映像を外部送信しない。
- 字幕・翻訳表示は AI の読み上げ応答だけを最新1件表示し、利用者の発話テキストは表示しない。フィードバックを明示的に有効にした通話だけ、分析用の利用者発話を別に一時収集する。OFF・画面離脱時等の破棄は[フィードバック設計](./011_conversation-feedback-design.md)に従う。
- 画面を離れる場合は通話を必ず終了する（バックグラウンド継続なし）。`close()` でマイク・接続を解放する。

### 5.5 ホームのカード選択

- ホームは専用 Bloc を持たない。「チャットで話す」は `/chats/new`、「通話で話す」は `/calls/random` へ `push` し、開始処理は遷移先の `ChatBloc` / `CallBloc` が行う。
- 遷移先で開始できなかった場合の表示は各 Bloc の Failure に従う。

### 5.6 PlanDetailBloc

| Event | 内容 |
|-------|------|
| `PlanDetailRequested(planId)` | プラン情報と契約状態を取得 |
| `PurchaseRequested` | ストア決済 → サーバー検証 |
| `RestoreRequested` | ストアの購入履歴をサーバーで検証 |

- 購入結果はサーバー検証に成功するまで利用権を付与したものとして扱わない。成功時に `EntitlementCubit` を更新する。
- 購入処理中は戻る操作を無効にする（画面側で `PopScope` を制御）。
- 購入トークンをログ・State の文字列表現に出さない。

## 6. Bloc 間の連携

- Bloc が他の Bloc を直接保持・購読しない。連携は次のいずれかとする。
  1. **Widget 層の `BlocListener`**: 例）`InitialSettingsBloc` が成功 → 画面が `StartupBloc` に `StartupStepCompleted` を add、`ProfileCubit` を更新。
  2. **UseCase / repository の共有ストリーム**: 例）プロフィール保存 UseCase が最新のプロフィールを流し、`ProfileCubit` が購読する。
- 初回は 1 を採用する。複数画面で同じ更新が必要になった場合に 2 へ移行する。
- `ProfileCubit` は起動時とプロフィールの保存・初期化成功時に更新する。`EntitlementCubit` は起動時、フォアグラウンド復帰時、購入・復元の検証成功時に再取得する。サーバーの権利拒否を受けた場合も再取得を促す。取得失敗は未確認・再試行可能として示し、Free と決めつけたり古い表示を認可の根拠にしたりしない。プロフィールはオフラインでも閲覧・保存できる。

## 7. 設定から開く再利用画面

- `/setting/tutorial`・`/setting/terms` は、`tutorial` / `terms` の Page を直接 import して表示する（D-04）。
- Page に `readOnly`（設定から開くモード）を引数で渡す。`readOnly` のとき:
  - Bloc / Cubit（`TutorialCubit` / `TermsCubit`）の保存系イベントを発行しない。表示済みフラグ・同意状態は保存しない。
  - 「さっそく始める」「同意して続ける」「同意しない」ボタンを表示しない。
  - 戻る操作で `pop` する（アプリ終了・後続画面への遷移は行わない）。
- 表示モードは Bloc の State に含めず、Page の引数と Widget の分岐で扱う。

## 8. エラー処理

- UseCase は `Result<T>` / `Failure` を返し、Bloc は Failure を State に載せる。例外を握りつぶさない。
- 画面内で扱える失敗は各画面の State に載せて再試行を提供し、起動時に画面で扱えない失敗だけ `StartupFailure` として SCR-ERR を表示する。
- Failure の種別: ネットワーク / タイムアウト / 認証 / レート制限 / プラン制限 / 不適切な応答 / 権限 / 不明。UI は l10n 文言で表示する。

## 9. テスト方針

- Bloc / Cubit は `bloc_test` と `mocktail`（UseCase のモック）でテストする。get_it は使わずコンストラクタに直接渡す。
- 必ずテストする状態遷移: 起動ステップの判定順、初期設定の保存失敗時にホームへ進まないこと、通話の権限拒否 / 戻る確認、購入のサーバー検証失敗時に利用権を付与しないこと、Free のプラン制限エラー。
- テストは `test/` に `lib/` と同じ構成で置く。

## 10. 未確定事項

| # | 内容 | 暫定の扱い |
|---|------|------------|
| 1 | `ProfileCubit` / `EntitlementCubit` の更新 | §6 の更新タイミングを実装し、復帰時の重複取得や失敗時の表示を検証する |
| 2 | プロフィールの安全な保存 | 個人情報になり得る表示名・画像は会話 DB と別のセキュアストレージ項目とし、画像の容量制限とバックアップ除外を検証する。サーバー同期しない |
| 3 | 通話のAI字幕とフィードバック入力 | AI の読み上げ応答だけを字幕表示する。振り返り有効時のみ利用者発話を端末メモリに一時収集し、画面には表示しない |
| 4 | 会話フィードバックの品質と制限 | `feedback` feature の `FeedbackBloc` が SCR-100 を担当。生成・削除と利用枠を検証する |
| 5 | プロフィール・利用権の API とデータ取得の詳細 | [共通モデル設計](./005_shared-models-design.md)に従い、後続の API 設計で定義する |
