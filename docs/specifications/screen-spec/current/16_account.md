# 16 アカウント

- **目的・条件**: `/setting/account` は `CognitoSession` 登録時のみ。保護対象画面に未認証で入る場合にも同ウィジェットを表示する。通常 DI では非 Web の Android/iOS、商用 HTTPS と Cognito の有効な設定等が必要。
- **表示・操作**: パスワード認証対応時はメールアドレス、パスワード、「ログイン」「パスワードをお忘れですか？」。非対応時は外部認証へのログイン、ログイン済み時はログアウトを表示。パスワード認証には有効な region 設定も必要。
- **状態**: 復元・処理中、認証失敗、期限切れ、パスワード再設定・認証チャレンジなど。戻る操作あり。
- **未確認**: 実 Cognito、全 MFA・再設定の実機表示。画像は未ログイン・パスワード方式のモック。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![アカウント](../image/account_widget_preview.png)

実装: `features/account/presentation/pages/cognito_account_screen.dart`、`app/di/dependencies.dart`
