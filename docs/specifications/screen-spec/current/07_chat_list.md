# 07 チャット一覧

- **目的・条件**: `/chats`。Cognito が登録されている構成ではサインインを要求する。
- **表示・操作**: 会話一覧、新規チャット。会話を選ぶと `/chats/:conversationId`、新規開始は `/chats/new`。
- **状態**: 読み込み中、読み込み失敗と再試行、空一覧、会話あり。画像は空一覧・アプリ起動中のみ履歴を保持する構成。
- **未確認**: 実サーバー履歴および実機表示。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![一覧](../image/chat_list_widget_preview.png)

実装: `features/chat_list/presentation/pages/chat_list_screen.dart`
