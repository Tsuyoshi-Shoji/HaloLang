# ダイアログ・シート一覧

以下は実装ウィジェットをモック状態で操作した**テスト用ウィジェットプレビュー（実機/実ストア確認ではない）**。個別操作・状態はリンク先の画面仕様を参照する。画像中の内容はテスト用であり、サービスの提供を意味しない。

| 所属 | 表示契機 | 画像 |
|---|---|---|
| [規約](04_terms.md) | iOS/Web で同意しない | [拒否案内](../image/terms_decline_dialog_widget_preview.png) |
| [初期設定](05_initial_settings.md) | 利用権未確認で対象外を選択 | [選択制限](../image/initial_restriction_dialog_widget_preview.png) |
| [プロフィール](13_profile.md) | 対象外の言語を選択 | [選択制限](../image/profile_restriction_dialog_widget_preview.png) |
| 同上 | 未保存の変更を破棄 | [破棄確認](../image/profile_discard_dialog_widget_preview.png) |
| 同上 | 写真の取得方法を選択 | [写真選択](../image/profile_photo_sheet_widget_preview.png) |
| 同上 | 生年月日を選択 | [日付ピッカー](../image/profile_date_dialog_widget_preview.png) |
| [チャット](08_chat.md) | 初回の送信確認 | [ローカル会話](../image/chat_consent_dialog_widget_preview.png)・[サーバー履歴](../image/chat_server_consent_dialog_widget_preview.png) |
| 同上 | 会話を削除 | [削除確認](../image/chat_delete_dialog_widget_preview.png) |
| 同上 | 職業別シナリオを選択 | [場面選択](../image/chat_scenario_sheet_widget_preview.png) |
| 同上 | 職業別場面での送信前 | [業務場面の注意](../image/chat_scenario_notice_dialog_widget_preview.png) |
| 同上 | AI 応答を通報 | [理由選択](../image/chat_report_dialog_widget_preview.png) |
| [通話](11_call.md) | マイク使用・方式別説明 | [Realtime](../image/call_consent_dialog_widget_preview.png)・[オンデバイス](../image/call_device_consent_dialog_widget_preview.png)・[Qwen 検証](../image/call_qwen_consent_dialog_widget_preview.png) |
| 同上 | 通話中に終了 | [終了確認](../image/call_end_dialog_widget_preview.png) |
| [カレンダー](09_calendar.md) | 日別フィードバックを生成・削除 | [生成確認](../image/calendar_generate_dialog_widget_preview.png)・[削除確認](../image/calendar_delete_dialog_widget_preview.png) |
| [フィードバック](20_feedback.md) | 会話の振り返りを生成・削除 | [生成確認](../image/feedback_generate_dialog_widget_preview.png)・[削除確認](../image/feedback_delete_dialog_widget_preview.png) |
| [設定](12_setting.md) | 会話履歴を削除 | [削除確認](../image/setting_delete_history_dialog_widget_preview.png) |
| 同上 | 通話後の振り返りを有効化 | [説明](../image/setting_call_feedback_dialog_widget_preview.png) |
| [学習記録](19_learning_records.md) | 記録を個別・全件削除 | [個別](../image/learning_records_delete_dialog_widget_preview.png)・[全件](../image/learning_records_delete_all_dialog_widget_preview.png) |

## 未撮影・未確認

- OS 標準のマイク・カメラ・写真権限ダイアログ、ストア購入シート、外部認証画面はネイティブ環境のサービスとプラットフォーム UI が必要。利用可能な Android/iOS 実機・エミュレーターがないため撮影できない。
- ライセンスの個別詳細は、テスト用バンドルに一覧が読み込まれず項目を選べなかった。[ライセンス画面](22_licenses.md)のプレビューは一覧未表示状態。
- 同じダイアログの全ロケール、全エラー、全利用権・サービス応答の組み合わせは未確認。撮影した同意文面は当該モック設定時の表示であり、本番での公開・利用可能性を示さない。
