# 22 ライセンス

- **目的・条件**: 設定の「ライセンス」から Flutter 標準の `showLicensePage` を開く。独立した GoRouter パスはない。
- **表示・操作**: `HaloLang`、Flutter の表示とライセンス一覧。戻る操作がある。ライセンス情報を選んだときの詳細は Flutter 標準画面に委ねられる。
- **状態・未確認**: テスト用バンドルにはライセンス一覧が表示されていない。実際の配布物のライセンス一覧・詳細は未確認。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![ライセンス](../image/licenses_widget_preview.png)

実装: `features/setting/presentation/pages/setting_screen.dart`
