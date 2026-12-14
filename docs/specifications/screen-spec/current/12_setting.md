# 12 設定

- **目的・条件**: `/setting` からプロフィールやアプリ設定を確認する。
- **表示・操作**: 名前、言語、職業、生年月日、会話モード、サブスクリプション、チュートリアル、規約、プライバシー、ライセンス。会話履歴は確認後に削除。お問い合わせ・学習記録・アカウント・通話設定は依存登録や通話可否により表示が変わる。
- **状態**: プロフィールの読み込み・失敗・再試行、利用権不明、履歴削除結果の通知。保存先により削除確認の説明が変わる。
- **未確認**: サーバー履歴・各外部サービスの実動作。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![設定](../image/setting_widget_preview.png)
![履歴削除確認](../image/setting_delete_history_dialog_widget_preview.png)
![通話設定を表示する構成](../image/setting_calls_widget_preview.png)
![通話後の振り返り設定](../image/setting_call_feedback_dialog_widget_preview.png)

実装: `features/setting/presentation/pages/setting_screen.dart`、`features/setting/presentation/widgets/call_settings.dart`
