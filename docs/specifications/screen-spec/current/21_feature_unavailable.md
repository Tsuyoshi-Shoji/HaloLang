# 21 機能利用不可

- **目的・条件**: 不明なルートのエラー、選択された通話情報が不正な場合などに表示する。
- **表示・操作**: 対象のタイトル、利用不可の案内、「ホーム」。操作で `/home` に移動する。表示条件により戻るボタンやナビゲーションが変わる。
- **状態・未確認**: すべての不正 URL と端末固有のナビゲーションは未確認。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![利用不可](../image/feature_unavailable_widget_preview.png)

実装: `features/error/presentation/pages/feature_unavailable_screen.dart`、`app/router/app_router.dart`
