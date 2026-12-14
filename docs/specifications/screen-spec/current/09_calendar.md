# 09 学習カレンダー

- **目的・条件**: `/calendar` で日別フィードバックを閲覧。Cognito 登録時はサインインを要求する。
- **表示・操作**: 月を切り替えて日付を選択し、チャット・通話の振り返りを表示する。条件を満たすとチャットの振り返りを生成でき、既存結果は確認後に削除できる。
- **状態**: 読み込み中、失敗、データなし、処理中。`FeedbackRepository` 未登録時は利用不可。
- **未確認**: 実データと日付・タイムゾーン、削除確認の実機動作。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![空カレンダー](../image/calendar_widget_preview.png)
![利用不可](../image/calendar_unavailable_widget_preview.png)
![生成確認](../image/calendar_generate_dialog_widget_preview.png)
![結果の例](../image/calendar_result_widget_preview.png)
![削除確認](../image/calendar_delete_dialog_widget_preview.png)

実装: `features/calendar/presentation/pages/calendar_screen.dart`
