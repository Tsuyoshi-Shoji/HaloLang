# 11 通話

- **目的・条件**: `/calls/random`、`/calls/selected`。ルート登録は[通話一覧](10_call_list.md)と同じ条件。後者に `CallSelection` がない場合は機能利用不可。Cognito 登録時はサインインを要求する。
- **表示・操作**: 「通話を開始」からマイク使用等の説明・同意を表示。通話中はマイク、スピーカー、字幕・翻訳、終了操作がある。終了は確認する。
- **状態**: 開始前、接続中、通話中、終了中、終了、失敗。非アクティブ等で接続中・通話中の停止処理を行う。
- **未確認**: 実機のマイク権限、接続・音声、終了確認、同意保存。画像は unavailable クライアントまたはモック状態で画面単体を描画したものであり通話実現性を示さない。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![開始前](../image/call_widget_preview.png)
![開始時説明](../image/call_consent_dialog_widget_preview.png)
![通話中のモック状態](../image/call_active_widget_preview.png)
![終了確認](../image/call_end_dialog_widget_preview.png)

実装: `features/calling/presentation/pages/call_screen.dart`
