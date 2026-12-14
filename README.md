# HaloLang

AI 相手と自然な1対1のチャット・音声会話を楽しむ iOS / Android 向け Flutter アプリ。

- **会話スタイル**: チャット形式 / ビデオ通話風
- **会話モード**: 日常会話 / ビジネス会話
- **会話言語（初期）**: 日本語・英語・中国語・韓国語（UI表示言語とは別）
- **体験**: SNS風のトーク一覧・1対1チャット・1対1通話と、任意の会話フィードバック。Standard / Premium のビジネス会話では、職業別の場面（17職業×5場面）で架空の相手役と練習でき、練習した場面・語彙を本文なしの学習記録として振り返れる（[職業別学習 設計](docs/architecture/017_occupation-learning-design.md)）。学習レベルの設定・推定、会話中の採点・添削、総合的な進捗管理は提供しない。初期のチャットはテキストのみ。

プロダクトの設計は [技術スタック](docs/tech-stack.md) と [課金設計](docs/strategy/monetization-design.md) を参照。

## 技術スタック

採用方針：Flutter / Dart, flutter_bloc, get_it, go_router, freezed, dio。既存の雛形は Riverpod を使用しており、実装着手時に Bloc / get_it へ移行する（[技術スタック](docs/tech-stack.md)）。

## 開発

Flutter stable（Dart 3.12 以上）、Node.js 24、Android Studio と Android SDK を用意する。iOS の開発には macOS と Xcode が必要。Android のライセンスが未承認の場合は `flutter doctor --android-licenses` を実行する。

Flutter のコマンドは `apps\mobile` で実行する。

```powershell
cd apps\mobile
flutter pub get
dart run build_runner build --delete-conflicting-outputs
flutter gen-l10n
dart format --output=none --set-exit-if-changed .
flutter analyze
flutter test
```

### 画面モック

画面仕様書・参考画像に基づくモックは、本体とは別のエントリーポイントで起動する。

```powershell
cd apps\mobile
flutter run -t lib\main_mock.dart
```

上部の「画面一覧」から全画面を開き、翻訳アイコンから日本語・英語・簡体字中国語・韓国語の表示を確認できる。チュートリアルは横スワイプで4ページを切り替える。画面遷移、選択状態、入力欄のみのモックで、通信・永続保存・AI応答生成・録音・撮影・課金・削除は行わない。価格・会話・法務文書は表示用サンプル。

画像と仕様書が異なる箇所は仕様書を優先し、生年月日・職業・添付操作・AIの個人名は表示しない。`apps\mobile\assets\images\mock` の人物・ブランド画像は既存素材から作成し、`conversation_bubbles.png` はホームの参考画像をもとに生成した装飾素材。

バックエンドと IaC の開発ツールはリポジトリ直下でセットアップする。API や CDK スタックはまだ実装していない。AWS CDK CLI は導入済みだが、`aws-cdk-lib` は依存関係の[脆弱性](https://github.com/advisories/GHSA-g3hv-75wg-m249)のため、`constructs` とともに導入を保留している。IaC 実装前に修正版とセキュリティ情報を確認する。

```powershell
cd ..\..
npm ci
npm run typecheck
npm run lint
npm test
```

`services\api`、`infrastructure\cdk` と `packages` にそれぞれ API、AWS CDK、共有契約を配置する。Flutter の feature や共通処理の配置は [ディレクトリ構成設計](docs/architecture/004_directory-structure-design.md) を参照。

開発規約は [.github/copilot-instructions.md](.github/copilot-instructions.md) を参照。
