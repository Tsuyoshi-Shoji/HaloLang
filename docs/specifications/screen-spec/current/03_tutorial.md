# 03 チュートリアル

- **目的・条件**: 会話機能の紹介。初回は `/tutorial`、設定からの閲覧は `/setting/tutorial`。
- **表示・操作**: 横スワイプで全4ページを閲覧。初回の最終ページに開始ボタンを表示し、完了を保存する。閲覧専用には戻る操作がある。
- **状態・未確認**: 保存中は操作制限、保存失敗はエラー表示。画像は各1ページ目のみで、全ページと実機表示は未確認。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![初回](../image/tutorial_widget_preview.png)
![閲覧専用](../image/tutorial_read_only_widget_preview.png)

実装: `features/tutorial/presentation/pages/`、`features/tutorial/presentation/widgets/tutorial_content.dart`
