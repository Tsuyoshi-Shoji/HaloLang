---
description: "テストコードの規約。ユニットテスト・Bloc テスト・ウィジェットテスト・統合テストを書くときに使う。"
applyTo: "apps/mobile/{test,integration_test}/**/*.dart"
---
# テスト規約

- `test/` は `lib/` と同じディレクトリ構成にし、ファイル名は `<対象>_test.dart`。
- モックは `mocktail` を使う（`mockito` のコード生成は使わない）。カスタム型を `any()` で使う場合は `registerFallbackValue` を `setUpAll` で登録する。
- Bloc / Cubit は `bloc_test` の `blocTest` で、`build` / `act` / `expect` / `verify` を明示する。
- テスト名は日本語で「〜のとき、〜になる」形式で書いてよい。`group` で対象メソッド・状況ごとにまとめる。
- 正常系だけでなく、エラー（ネットワーク失敗・タイムアウト・空応答）や境界値もテストする。
- 学習言語（`ja` / `en` / `zh` / `ko`）や会話モード（`daily` / `business`）に依存するロジックは、全組み合わせを網羅できるようにパラメータ化する。
- ウィジェットテストでは `MaterialApp` に `localizationsDelegates` と `supportedLocales` を設定してから pump する。
- 実際のネットワーク・AI API をテストから呼ばない。必ずフェイク / モックを使う。
- `integration_test/` は主要なユーザーフロー（言語選択 → 会話開始 → メッセージ送受信）を対象とする。
