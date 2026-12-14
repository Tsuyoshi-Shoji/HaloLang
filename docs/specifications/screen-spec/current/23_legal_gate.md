# 23 リリースの法務ゲート

- **目的・条件**: リリース起動時に `currentLegalVersion` と `approvedLegalVersion` が一致しなければ通常アプリを起動せず、利用不可を表示する。現在の承認版は null。
- **表示・操作**: 「利用規約とプライバシーポリシーはまだ正式に承認されていません。この版の HaloLang はご利用いただけません。」を表示。アプリ内の操作ボタンはない。
- **状態・未確認**: ゲート自体は変更していない。画像は `buildStartupApp(releaseMode: true)` をテスト内で描画したもので、右上のデバッグ表示はテスト環境由来。実機・配布版は未確認。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![法務ゲート](../image/legal_release_gate_widget_preview.png)

実装: `main.dart`、`features/terms/domain/legal_documents.dart`
