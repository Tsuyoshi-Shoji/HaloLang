# 14 サブスクリプション

- **目的・条件**: `/setting/subscription` で契約状態とプランを表示。
- **表示・操作**: Free、スタンダード、プレミアムの「詳細を見る」、購入の復元、再試行。詳細は[別画面](15_plan_detail.md)。ストア提供情報があれば価格を表示する。
- **状態**: 取得・購入・復元処理中、保留、キャンセル、検証済み・未検証、サービス利用不可、販売停止。
- **未確認**: 実ストアの商品・価格、購入・復元とサーバー検証。画像はストア未接続のテスト状態。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![サブスクリプション](../image/subscription_widget_preview.png)

実装: `features/setting/presentation/pages/subscription_screen.dart`
