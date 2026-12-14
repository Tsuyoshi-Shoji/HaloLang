# 01 スプラッシュ

- **目的・条件**: 起動状態の判定中、`/splash` でロゴ画像を表示する。
- **表示・操作**: 画面全面に `assets/images/mock/splash.png` を描画。利用者による操作はない。
- **遷移・状態**: 起動処理の結果に従いチュートリアル、規約、初期設定、ホームまたは起動エラーへ進む。
- **未確認**: 実機の起動時間と画像表示。公開版の法務ゲートは[別画面](23_legal_gate.md)。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![スプラッシュ](../image/splash_widget_preview.png)

実装: `features/splash/presentation/pages/splash_screen.dart`、`app/router/app_router.dart`
