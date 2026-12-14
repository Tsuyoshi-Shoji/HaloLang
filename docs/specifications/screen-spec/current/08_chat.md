# 08 チャット

- **目的・条件**: `/chats/new` または `/chats/:conversationId`。Cognito 登録時はサインインを要求する。
- **表示・操作**: 相手、学習言語・会話モード、会話、入力欄、送信。空の場合「メッセージを送信して、会話を始めましょう。」。メニューから会話を削除し、条件に応じてフィードバックへ進む。
- **状態**: プロフィール読み込み・失敗、生成中・ストリーミング・送信失敗、利用制限。初回送信ではデータ送信同意、職業別場面では追加の注意確認がある。報告と場面選択は条件付き。
- **未確認**: サーバー通信、応答報告、場面選択・シナリオ注意の実機動作。[ダイアログ一覧](24_dialogs.md)参照。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![チャット](../image/chat_widget_preview.png)
![送信同意](../image/chat_consent_dialog_widget_preview.png)
![会話削除](../image/chat_delete_dialog_widget_preview.png)
![職業別場面の選択状態](../image/chat_scenario_widget_preview.png)
![報告対象のある状態](../image/chat_report_widget_preview.png)
![サーバー履歴の表示状態](../image/chat_server_widget_preview.png)

実装: `features/chat/presentation/pages/chat_screen.dart`
