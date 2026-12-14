# 17 サーバーアカウント削除

- **目的・条件**: `/setting/account-deletion` は `AccountDeletion` 登録時のみ。実際のルートは `LiveAccountDeletionScreen` を使用する。
- **表示・操作**: サーバー上のアカウントと関連データを削除する説明、未ログイン時の「アカウント」、削除状況確認。ログイン済み・未処理の場合は確認チェックと削除操作を表示。
- **状態**: 確認中、受付・再試行中・完了・不明、最近のログイン要求、クリーンアップ失敗、利用不可。完了後はレシートを消去できる。
- **未確認**: 実サーバー削除と購入状態への影響。画像は未ログイン・削除受付なしのモック。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![アカウント削除](../image/account_deletion_widget_preview.png)

実装: `features/account/presentation/pages/live_account_deletion_screen.dart`
