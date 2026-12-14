# 13 プロフィール

- **目的・条件**: 設定から `/setting/profile` を開き、プロフィールを編集する。
- **表示・操作**: 名前、写真、学習言語、会話モード、任意の職業・生年月日を編集し保存。写真は「写真を撮る」「写真を選ぶ」から選択する。未保存で戻ると破棄確認を表示。
- **状態**: 読み込み・保存・写真アクセスの失敗、処理中、利用権に応じた選択制限。生年月日選択には標準日付ピッカーを使う。
- **未確認**: カメラ・写真ライブラリ権限、選択制限・日付選択の実機動作。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![プロフィール](../image/profile_widget_preview.png)
![写真選択](../image/profile_photo_sheet_widget_preview.png)
![変更の破棄確認](../image/profile_discard_dialog_widget_preview.png)
![日付選択](../image/profile_date_dialog_widget_preview.png)
![利用権による選択制限](../image/profile_restriction_dialog_widget_preview.png)

実装: `features/setting/presentation/pages/profile_screen.dart`、`features/setting/presentation/widgets/`
