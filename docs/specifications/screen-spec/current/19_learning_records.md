# 19 学習記録

- **目的・条件**: `/setting/learning-records` は `OccupationLearningRepository` 登録時のみ。Cognito 登録時はサインインを要求する。
- **表示・操作**: 職業別場面・語彙・ヒントの学習記録。記録ごと、または全件を確認後に削除する。
- **状態**: 読み込み中、読み込み失敗・再試行、空、記録一覧、削除中・結果通知。職業別カタログの取得失敗も扱う。
- **未確認**: 実サーバーの記録・削除。画像はモック。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![学習記録](../image/learning_records_widget_preview.png)
![記録がある場合](../image/learning_records_result_widget_preview.png)
![個別削除確認](../image/learning_records_delete_dialog_widget_preview.png)
![全件削除確認](../image/learning_records_delete_all_dialog_widget_preview.png)

実装: `features/occupation_learning/presentation/pages/learning_records_screen.dart`
