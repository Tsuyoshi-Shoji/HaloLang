# クローズドテスト移行確認 2026-12-26

[共通契約](stages-3-6-common-contracts.md)・[作業契約](stages-3-6-working-contract.md)の12月25日Android検証後の節に対する追補。移行保留。商用判定は [判定台帳](../plans/release-readiness.md) に従う。販売・変更許可、商用通話、問い合わせの固定拒否を維持する。

## ローカルでの確認

- main の f2a4436 を基準に単独作業。agent-1〜4 の別作業ツリーは変更せず、開始時の CI、通話、SSE、翻訳・生成物と関連試験等19ファイルの差分を保持。共有DI・SAM・法務原本の変更なし。
- npm run typecheck、npm run lint、npm test（861件）、npm run api:build、法務サイトの node --test（build と contact-form の8件）が成功。dart format、flutter analyze --no-pub、flutter test --no-pub で振り返り・購読画面・法務ゲート・一括同意保存・通話/チャットCubitの123件成功。Windows上の全件試験はSQLCipher制約のため未実施。
- Profile の birthDate は旧値削除だけが残る。設定の購入画面で無料・標準・プレミアムの販売停止時に新規購入と変更を提供しないこと、復元の成否、ストア管理リンクを模擬確認。販売停止と復元の可否を分ける。
- チャットは ExternalAiConsentGatedChatClient、通話は CallCubit、振り返りは DioFeedbackRepository で同意を確認。振り返りのチャット・通話双方で旧版、拒否、再同意、再拒否を同じ保存先で試験。旧 chat_data_consent_server / chat_data_consent_memory（版1）と halolang.call_data_consent（既定版2）は維持。撤去案では旧値を無視し、現行の一括同意を再確認。旧版への切戻しとバックアップ復元を試験した後に削除可否を別途決める。
- Android は app.halolang.mobile と Kotlin の app/halolang/mobile/MainActivity.kt が一致。配布入口は lib/main.dart。ソースには通信・ネットワーク状態/変更・音声設定・録音があり、誤った CAPTURE_AUDIO_OUTPUT 宣言を除外。preReleaseBuild にアップロード署名検証があり、統合済みrelease Manifest は未取得。署名承認後に実際の権限・exported・バックアップ規則・入口を照合する。

## 原価停止と環境案（未承認）

初回は案Aの本番閉鎖を維持し合成データと模擬応答だけを推奨。外部接続の受入には案BでAWSアカウント、表、鍵、権限、キュー、通知宛先を分離する。追加費用が発生し得るため上限と停止責任者の決定前は作成しない。UTC/JST、744円と1.4円/分、90分と900分は判断保留。

chat-api、api-runtime、SAMのCostGuardTable・IAMは接続済み。QwenCallControl を生成する共有runtimeは存在しない。将来の組み立て時に withQwenCostGuard で既存依存を包む。停止読取は毎回行い、職業別も独立して確認。開始許可の検証、予約の所有者・fence・revision、接続確定、延長、停止証明、精算の接続は別途必要。模擬リレーから実上流へ接続しない。

1. 空表は停止。管理API未接続。管理経路を一般利用の停止判定から分離し、環境と機能を限定した管理者認証・再認証、操作理由と承認記録を必須とする案。欠損と読取失敗を区別し、初期状態は off、revision は null。通常起動で自動開放しない。
2. 予算・監視・通知試験後、承認された機能だけを changeManual の期待状態・版付きで変更し、操作者・日時・理由・新旧版を監査。競合や応答喪失時は再読込し、不明時は上流を遮断。販売と通話の固定拒否は別途維持。
3. 原価、AI障害、安全違反、未精算、通知失敗を監視。異常時は対象機能を停止し、重大事象はWorkspaceメールのみ。配送失敗時は管理者が監視画面で未達を確認し、復旧まで閉鎖。原因除去と未精算照合後、手動承認して一機能ずつ再確認。

## ストアと公開準備

Google voided は purchaseToken を取得し返金種別を区別しない。通知IDで重複を抑止し、workerの例外は部分失敗、SAMは最大受信8回でDLQ。全額・一部を一律失効すると過剰な権利剥奪の恐れがある。ストア再照会で確定し、不明分は保留する案を推奨。一時障害は再送、恒久不正は隔離する案について、重複・順序逆転・照会失敗・DLQ再投入で二重更新がないことを承認後に検証。

審査アクセス文案（承認後に実機で再照合）「起動後に表示言語を選び、規約を確認してください。外部AIへの送信を拒否しても先へ進めます。設定の購読画面でプラン詳細、購入の復元、ストア管理案内を確認できます。新規購入・変更・商用通話は停止中です。」権限回避は設けない。現在は development-7、approvedLegalVersion=null でrelease起動を遮断するため、この手順はまだ使えない。

限定版を別途承認する案は対象機能を明記して正式版で再同意、正式版を先に承認する案は公開内容の確定まで配布を待つ。どちらも同意撤回、noticeVersion、特商法の開示期限、公開氏名・連絡先を確認する。Pagesは公開前に草案混入を検査し、公開後に各言語URLをHTTPS・未ログインで照合。データセーフティ入力候補は会話本文・音声・端末識別子・購入情報の送信先、目的、保持、削除を配布版の実通信に照合して確定する。問い合わせフォームは公開せず、受付と管理APIの拒否を維持。通知、監視、実削除、対応担当の受入後に解除を判断する。

## 端末と安全性の受入

- 前回のメモリDB20件と永続試験を分ける。実機では合成履歴を保存し、強制終了・再起動後に確認。旧スキーマからの移行失敗時は原本保全を確認。会話は90日ちょうどまで、学習は180日未満だけを表示し、各境界の前後1msと削除失敗後の再試行を検証。別端末への復元で app.sqlite の学習・設定と同意版を確認し、会話DBと鍵が移らないことを確認する。
- ja/en/zh-Hans/ko ごとに危険100・安全100以上、計800件以上。利用許諾を確認した合成例を日常・業務に割り振り、母語話者2名で独立判定、不一致は第三者確認。発話本文をログに残さず例ID・モデル版・期待値・結果・重大度を記録。重大見逃し1件以上で停止し、修正後に全件再評価。実AI・音声評価は未承認。

## Android追加結果

OneDrive外の一時コピーと読み取り専用AVD halolang_sqlcipher_poc で flutter test --no-pub integration_test/sqlcipher_persistence_test.dart -d emulator-5560 を実行し2件成功。専用の一時ファイルとFlutterSecureStorageの試験用キーで、合成した日次振り返りの再オープン、鍵喪失・不一致後に別鍵の空DBとなることを確認。失った会話の復元はできない。OS再起動、実機、バックアップ復元の受入は残る。

debug統合Manifestの入口は app.halolang.mobile.MainActivity。ソース記載分に加え BLUETOOTH、WAKE_LOCK、com.android.vending.BILLING、アプリ固有の DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION がある。releaseで再確認する。flutter_webrtc のKotlinプラグイン適用に将来の非互換警告あり。
