# 10 通話一覧

- **目的・条件**: `/calls` はオンデバイス通話が有効、または `RealtimeCallClient` が unavailable 実装以外のときだけ登録。Cognito 登録時はサインインを要求する。
- **表示・操作**: 日常・ビジネス、学習言語、音声の選択とランダム通話。プロフィール設定・購読への導線がある。
- **状態**: 読み込み、プロフィール失敗、利用権不明、利用制限、通話可能。画像は利用権不明を直接描画したもので、実際にルートが公開される証拠ではない。
- **未確認**: 実音声や有料利用権の提供状況。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![通話一覧](../image/call_list_widget_preview.png)

実装: `features/call_list/presentation/pages/call_list_screen.dart`、`app/router/app_router.dart`
