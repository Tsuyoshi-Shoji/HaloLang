---
description: "選択中のファイル / クラスに対するユニットテスト・Bloc テスト・ウィジェットテストを作成する"
argument-hint: "テスト対象（未指定ならアクティブなファイル）"
agent: "agent"
---
${input:target:テスト対象のファイルまたはクラス（空欄なら現在のファイル）} のテストを作成してください。

[testing.instructions.md](../instructions/testing.instructions.md) に従ってください。

## 要件
- 対象の種類に応じて使い分ける: 純粋な Dart → `test`、Bloc / Cubit → `blocTest`、Widget → `testWidgets`。
- 依存は `mocktail` でモックし、実際のネットワーク / AI API は呼ばない。
- 正常系・異常系（ネットワーク失敗、タイムアウト、空応答、ストリーム途中のエラー）・境界値を網羅する。
- 学習言語 / 会話モードに依存するロジックはパラメータ化して全組み合わせをテストする。
- 作成後に `flutter test <作成したファイル>` を実行し、すべて通ることを確認する。失敗した場合は、テストとプロダクトコードのどちらが誤っているかを判断して報告する。
