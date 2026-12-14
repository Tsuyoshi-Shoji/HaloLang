---
description: "新しい学習対象言語（例: スペイン語）を追加する。enum、AI プロンプト、STT / TTS ロケール、UI 文言、テストを一括更新する"
argument-hint: "追加する言語（例: es スペイン語）"
agent: "agent"
---
学習対象言語 **${input:language:言語コードと言語名（例: es スペイン語）}** を追加してください。

[copilot-instructions.md](../copilot-instructions.md) と [ai-conversation.instructions.md](../instructions/ai-conversation.instructions.md) に従ってください。

## 更新対象
1. `LearningLanguage` enum に値を追加し、網羅的 `switch` でコンパイルエラーになる箇所をすべて対応する。
2. サーバー側で管理するシステムプロンプト（`daily` / `business` 両モード）。
3. STT / TTS のロケール対応。
4. 言語選択画面の表示名・アイコン（国旗ではなく言語名を推奨）と、全 ARB への文言追加。
5. UI 表示言語としても追加する場合は、新しい `app_<code>.arb` と `supportedLocales`。
6. 関連テストのパラメータに新しい言語を追加する。
7. `flutter gen-l10n`, `flutter analyze`, `flutter test` を実行して確認する。

最後に、変更したファイルの一覧と、翻訳・ネイティブチェックが必要な箇所を報告してください。
