# HaloLang — Copilot Instructions

## プロダクト概要

HaloLang は **AI との会話で語学を学ぶ** iOS / Android 向け Flutter アプリ。

- **会話スタイル**: `chat`（テキストチャット）と `videoCall`（AI アバターとのビデオ通話風・音声中心）
- **会話モード**: `daily`（日常会話）と `business`（ビジネス会話）
- **初期対応の学習言語**: 日本語 `ja` / 英語 `en` / 中国語 `zh`（初期は簡体字 `zh-Hans`）/ 韓国語 `ko`
- **UI 表示言語**と**学習対象言語**は別の概念。混同しないこと（例: UI は日本語、学習は韓国語）。

## 応答・記述ルール

- Copilot の応答、コードコメント、ドキュメント、コミットメッセージは**日本語**で書く。識別子（クラス名・変数名など）は英語。
- 新しい依存パッケージの追加、アーキテクチャの変更は、理由を説明してから行う。

## 技術スタック

| 用途 | 採用 |
|------|------|
| フレームワーク | Flutter（stable）/ Dart（null safety, Dart 3 の機能を活用） |
| 状態管理 | `flutter_bloc`（Bloc / Cubit） |
| ルーティング | `go_router` |
| DI | `get_it` + `RepositoryProvider` / `BlocProvider` |
| モデル | `freezed` + `json_serializable`（コード生成） |
| HTTP | `dio` |
| 多言語化 | `flutter_localizations` + ARB（`flutter gen-l10n`） |
| テスト | `flutter_test`, `bloc_test`, `mocktail` |
| Lint | `flutter_lints`（`analysis_options.yaml`） |

> プロジェクト初期のため、上記パッケージは未導入の場合がある。導入時は `flutter pub add` を使う。

## アーキテクチャ（feature-first + クリーンアーキテクチャ）

リポジトリは `apps/mobile/` のモノレポ構成。Flutter アプリは `apps/mobile/` 配下に置く（詳細は [docs/tech-stack.md](../docs/tech-stack.md)）。feature は仕様書の番号単位（splash, tutorial, terms …）で分ける。

```
apps/mobile/
  lib/
    main.dart
    app/                # App ウィジェット、ルーター、DI 設定、テーマ
    core/               # 横断関心事（エラー型, ネットワーク, AI クライアント抽象, 音声, ロガー）
    features/
      <feature>/
        presentation/   # bloc/, pages/, widgets/
        application/    # usecase（ユースケース）
        domain/         # entity, repository インターフェース
        data/           # datasource, DTO, repository 実装
    l10n/               # ARB ファイル
  test/                 # lib/ と同じ構成でミラーする
  integration_test/
```

- 状態管理は `flutter_bloc`、DI は `get_it`。
- 依存の向きは `presentation → application → domain ← data`。`domain` は Flutter / 外部パッケージに依存しない純粋な Dart にする。
- 再利用する画面（設定から開くチュートリアル・規約など）は共通部品扱いせず、feature 間の直接 import を許可する。
- 言語・モード・スタイルは文字列ではなく enum（`LearningLanguage`, `ConversationMode`, `SessionStyle`）で扱う。

## AI 会話機能の原則

- **API キーや秘密情報をアプリに埋め込まない。** LLM / STT / TTS 呼び出しは自前のバックエンド（プロキシ）経由とし、アプリは `AiChatClient` などの抽象インターフェース越しに利用する。
- AI の応答はストリーミング（`Stream`）で受け取り、UI に逐次表示できる設計にする。
- システムプロンプトはサーバー側で「学習言語 × 会話モード（× 職業 × 場面）」から組み立て、一箇所で管理する。職業・場面は `business` チャットの職業別シナリオのみで、アプリからは職業コードと場面 ID だけを送る。学習レベルの設定・推定は行わない。
- ネットワークエラー・タイムアウト・レート制限・不適切な応答を必ず考慮し、ユーザーに分かる形で表示する。
- 会話ログなどの個人データは最小限だけ保存し、ログ出力に会話本文や個人情報を含めない。

## セキュリティ（課金ありの商用アプリ）

[docs/security/security-principles.md](../docs/security/security-principles.md) の MUST 項目は必ず守る。特に以下に違反するコードは書かない。

- 課金状態・利用上限・権限の判定はサーバー側で行う（クライアントを信用しない）。購入はサーバー側で検証する。
- 秘密情報をアプリに含めない。トークンは `flutter_secure_storage` に保存する。
- ログに個人情報・会話本文・トークンを出さない。通信は HTTPS のみ。

## 法令遵守とリリース判定

設計・実装・公開・運用では、配信地域と実際の機能・データ処理に適用される法令を遵守する。個人情報の保護、安全管理措置、課金・広告表示に影響する変更は、[商用リリース判定チェックリスト](../docs/plans/release-readiness.md)に従って確認する。ストア審査への適合は、法令遵守の確認に代わるものではない。

法務・セキュリティ・リリースの最終判断は運営責任者が行う。外部専門家や資格保持者の承認は、法令・契約・ストア規約等で明示的に義務付けられる場合を除き一律の必須条件としない。責任者は法令、公的機関の資料、公式規約、実装と実際の設定に基づき確認日・判断根拠・結果を記録し、必要と判断した場合に外部専門家へ相談する。重大なリスクや法令上の不明点が未解決の場合は該当処理の公開を保留する。

## 開発コマンド

```powershell
flutter pub get
dart run build_runner build --delete-conflicting-outputs   # freezed / json_serializable
flutter gen-l10n
dart format .
flutter analyze
flutter test
flutter test integration_test   # 実機またはエミュレーター必須
```

変更後は少なくとも `dart format`, `flutter analyze`, 関連する `flutter test` が通ることを確認する。

## コーディング規約（全体）

- [Effective Dart](https://dart.dev/effective-dart) に従う。ファイル名は `snake_case.dart`。
- ウィジェットは小さく分割し、可能な限り `const` コンストラクタを使う。
- UI に表示する文字列はハードコードせず、ARB（`AppLocalizations`）経由にする。
- 生成ファイル（`*.g.dart`, `*.freezed.dart`）は手で編集しない。
- 詳細は `.github/instructions/` 配下のファイル別ルールを参照。
