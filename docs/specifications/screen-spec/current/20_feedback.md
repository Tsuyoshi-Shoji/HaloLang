# 20 会話フィードバック

- **目的・条件**: `/chats/:conversationId/feedback` は `FeedbackRepository` 登録時のみ。通常 DI では商用アカウント構成に加え `ENABLE_STORE_BILLING` と `ENABLE_CHAT_FEEDBACK` が必要。Cognito 登録時はサインインを要求する。
- **表示・操作**: AI による参考情報の注意、5軸ごとの点数または評価材料なし・短い理由・根拠発話番号、今回見られた強み、次に試す行動。旧結果で個別の次の行動がない場合のみ従来の練習ヒントを表示する。結果がない場合、有料利用権があれば「今回の会話を振り返る」。生成・削除は確認後に実行。
- **状態**: 読み込み・処理中、結果なし、結果あり、資料不足、制限、競合、安全性、プラン、サービス利用不可、再試行。
- **未確認**: 実ストア・サーバーと結果削除確認の実機動作。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![フィードバック](../image/feedback_widget_preview.png)
![生成確認](../image/feedback_generate_dialog_widget_preview.png)
![結果の例](../image/feedback_result_widget_preview.png)
![削除確認](../image/feedback_delete_dialog_widget_preview.png)

実装: `features/feedback/presentation/pages/feedback_screen.dart`
