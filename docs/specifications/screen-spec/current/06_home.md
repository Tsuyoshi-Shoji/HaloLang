# 06 ホーム

- **目的・条件**: 起動設定を完了した後の `/home`。
- **表示・操作**: 「ようこそ！」「チャットで話す」から `/chats/new` へ。通話が利用可能な構成では通話入口も表示。下部ナビゲーションでチャット一覧・学習カレンダー・設定、通話有効時は通話一覧へ移動。
- **状態・未確認**: 通話ボタンの有無はルーターの `_canCall` に依存する。実サービスの提供状態は未確認。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![ホーム](../image/home_widget_preview.png)

実装: `features/home/presentation/pages/home_screen.dart`、`features/home/presentation/widgets/home_content.dart`
