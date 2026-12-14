# 05 初期設定

- **目的・条件**: 起動判定で初期設定が必要な場合の `/initial-settings`。
- **表示・操作**: 名前、学習言語、会話モード、任意の職業を設定して完了する。表示言語と学習言語は別。未選択・利用権に応じた制限案内がある。
- **状態**: 名前入力エラー、保存中・失敗、利用権確認中・不明。選択不可の言語・モードを押すと理由のダイアログを表示する。
- **未確認**: 実ストア利用権や全選択肢の組み合わせの実機動作。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![初期設定](../image/initial_settings_widget_preview.png)
![利用権確認不可](../image/initial_restriction_dialog_widget_preview.png)

実装: `features/initial_settings/presentation/pages/initial_settings_screen.dart`
