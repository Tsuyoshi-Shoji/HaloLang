# 現行画面仕様の索引

対象は `apps/mobile/lib/app/router/app_router.dart` の実装画面、そこから Flutter の Navigator で開く画面、および `main.dart` のリリース法務ゲート。`main_mock.dart` 専用のモック画面は含めない。21画面という従来の暫定集計にプラン詳細と Flutter 標準ライセンス画面を加え、**23画面**として整理する。チュートリアルと規約の閲覧専用表示はそれぞれ同一画面の変種として数える。

| 番号 | 画面 | アクセス・登録条件 |
|---|---|---|
| 01 | [スプラッシュ](current/01_splash.md) | `/splash` |
| 02 | [起動エラー](current/02_startup_error.md) | `/error`、起動状態の読み込み失敗 |
| 03 | [チュートリアル](current/03_tutorial.md) | `/tutorial`、`/setting/tutorial` |
| 04 | [規約・プライバシー](current/04_terms.md) | `/terms`、`/setting/legal` |
| 05 | [初期設定](current/05_initial_settings.md) | `/initial-settings` |
| 06 | [ホーム](current/06_home.md) | `/home` |
| 07 | [チャット一覧](current/07_chat_list.md) | `/chats`、条件付き認証 |
| 08 | [チャット](current/08_chat.md) | `/chats/new`、`/chats/:conversationId`、条件付き認証 |
| 09 | [学習カレンダー](current/09_calendar.md) | `/calendar`、条件付き認証 |
| 10 | [通話一覧](current/10_call_list.md) | `/calls`、通話可能構成のみ |
| 11 | [通話](current/11_call.md) | `/calls/random`、`/calls/selected`、通話可能構成のみ |
| 12 | [設定](current/12_setting.md) | `/setting` |
| 13 | [プロフィール](current/13_profile.md) | `/setting/profile` |
| 14 | [サブスクリプション](current/14_subscription.md) | `/setting/subscription` |
| 15 | [プラン詳細](current/15_plan_detail.md) | 購読画面から Navigator で表示 |
| 16 | [アカウント](current/16_account.md) | `/setting/account`、Cognito 登録時のみ |
| 17 | [アカウント削除](current/17_account_deletion.md) | `/setting/account-deletion`、削除機能登録時のみ |
| 18 | [お問い合わせ](current/18_contact.md) | `/setting/contact`、問い合わせ機能登録時のみ |
| 19 | [学習記録](current/19_learning_records.md) | `/setting/learning-records`、記録機能登録時のみ |
| 20 | [会話フィードバック](current/20_feedback.md) | `/chats/:conversationId/feedback`、機能登録時のみ |
| 21 | [機能利用不可](current/21_feature_unavailable.md) | 不明ルート等 |
| 22 | [ライセンス](current/22_licenses.md) | 設定から Flutter 標準画面を表示 |
| 23 | [リリース法務ゲート](current/23_legal_gate.md) | リリースで法務文書未承認の場合 |

[ダイアログ・シートと未撮影項目](current/24_dialogs.md)

## 共通条件と画像の注意

起動時は `StartupBloc` に応じて `/splash`、`/error`、`/tutorial`、`/terms`、`/initial-settings`、`/home` にリダイレクトされ、ホーム到達前は他ルートに進めない。Cognito 登録時、保護対象ルートではサインインが必要。条件付き機能の有無は各画面を参照。

画像は実装ウィジェットをモック依存・状態で直接描画した**テスト用ウィジェットプレビュー（実機/実ストア確認ではない）**。上部の黄色い「テスト用プレビュー」は製品 UI ではない。法務ゲートは変更せず、その画面自体をテストで描画した。画像は公開条件を満たすこと、実サービス・権限・課金・認証が動作することを示さない。国旗絵文字はテスト用フォントでは国コード文字で代替表示され、実機とは異なる。日本語・韓国語にはテスト環境の代替フォントを使用した。

## 移行注記

既存の番号付きディレクトリ内の仕様書と画像は旧資料として保持し、各仕様書の冒頭に旧資料である旨を記載した。旧番号、表示例、遷移や計画は現行仕様ではない。現行プレビューのみ `image/` に置き、`widget_preview` の名前で区別する。旧資料にある特定商取引法の独立画面など、現行ルートで確認できないものは画面一覧に含めない。
