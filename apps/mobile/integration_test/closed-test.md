# クローズドテスト候補の端末受入

## 2027-01-02 残対応の追加実装状況

この節は下記の過去の「未決」「自動消去しない」という記述に優先する。個別会話削除は実装・模擬試験のみで実DB未受入、読取不能DBの初期化は未実装であり、リリース可能という意味ではない。

- 読取可能な会話専用DBは、商用移行時に由来不明・開発由来も含む旧履歴を削除し、ページ整理の完了まで利用を許さない。未知の方針版や読取不能DBは従来どおり封止する。
- 学習記録の旧保存先に移行後の行が再出現した場合は、行を再照合して旧保存先の学習記録だけを削除し、ページ整理を再試行する。由来不明・開発由来の商用移行も対象行を消去する。設定・プロフィール・同意は削除しない。旧版の同時書込み・復元との実環境競合は未受入。
- 日次振り返りの日時不正・未来・判定不能・未知種別は保持期限処理と月別読取の検出時に、読取後に変更されていない対象行だけ削除する。削除失敗や競合時は成功扱いせず、月別読取は利用不可とする。時計のずれや旧版の記録も失われ得る。
- 個別会話削除の確認画面に全日付・両種類の日次結果も消えることを4言語で示す。確定時に同一DBインスタンスの表示と生成結果を封止し、会話の保存キューを待つ前にDB内へ削除保留を書き込む。対象会話・全日次結果・保留解除を一つのトランザクションで実行し、失敗時は起動・復帰時に再試行する。保留中はカレンダーの表示済み結果と遅延結果も破棄する。会話DBを開けないメモリ代替では削除成功を返さない。
- 現行版同士の異なる会話DB接続に向け、版3で永続世代を追加した。個別削除保留の登録と世代更新、全履歴削除と世代更新はいずれも同一トランザクション。日次・個別振り返りは生成前に世代と元会話の存在を確認し、保存トランザクションでも保留なし・世代一致を検査する。版2からの移行は既存データを残し、版3の世代表欠落は再作成せず利用を拒否する。
- **残る制約**：保留を書き込めない場合は実プロセス中は封止・失敗通知するが、保存できない状態でプロセスが終了すると次回起動時に意図を復元できない。削除要求の受理・未受理を利用者に明確にし、復帰後の再操作が必要。旧版は永続世代を検査しないため、旧版の同時実行・復元は解決済みとしない。別接続で既に表示中の画面への即時通知や、別接続からの会話自体の再保存も本世代照合の対象外。実DBで保留の耐久性、版2移行、トランザクション、WAL・複数接続・強制終了を検証するまで受入しない。
- **読取不能DBの初期化**：従来ファイルは名前だけでは実際に専用DBか、未知版が設定・未精算情報を含まないか証明できないため削除しない。新規分はDBの用途・所有関係を別に耐久記録し、復元・置換・DB接続中断・鍵／WALを含む初期化の整合性を確認する方式が候補。既存ファイルを対象とするには由来を確認できる証拠と運用・受入が必要。対象を証明できない場合は封止を継続する。
- 永続世代追加前の `flutter test --no-pub test\features\calendar\presentation\pages\calendar_screen_test.dart test\features\chat\presentation\pages\chat_screen_test.dart test\features\chat\data\chat_retention_failure_test.dart test\features\chat\data\drift_chat_session_deletion_failure_test.dart test\features\feedback\data\local_feedback_retention_failure_test.dart test\features\feedback\data\local_call_feedback_retention_test.dart` は模擬28件成功、`flutter analyze --no-pub` は成功。
- 永続世代を追加後の `flutter test --no-pub test\features\feedback\data\local_call_feedback_retention_test.dart test\features\feedback\data\local_feedback_retention_failure_test.dart test\features\chat\data\chat_retention_failure_test.dart test\features\chat\data\drift_chat_session_deletion_failure_test.dart test\features\calendar\presentation\pages\calendar_screen_test.dart` は模擬25件成功、`flutter analyze --no-pub` は成功。`flutter test --no-pub test\core\database\database_opener_test.dart --plain-name '振り返りの共有世代'` は8件すべてSQLCipher DLLのApplication Control遮断（4551）により実行開始前に失敗し、実DBは未受入。
- 直前の候補で `flutter test --no-pub test\core\storage\conversation_storage_policy_test.dart test\core\storage\learning_record_separation_test.dart test\core\storage\daily_feedback_retention_test.dart test\features\feedback\data\local_feedback_retention_failure_test.dart test\core\storage\learning_record_separation_database_test.dart` は24件成功・実DB 2件失敗。さらに途中候補で `flutter test --no-pub test\features\chat\data\drift_chat_session_repository_test.dart --plain-name '削除途中の失敗は保留され、再開時に日次と会話を削除する'` は実DB開始前に失敗。いずれもApplication ControlによるSQLCipher DLL遮断（4551）であり、設定変更・迂回は行っていない。実DB・WAL／SHM・復元・実機・署名済み配布物は未受入。旧バックアップ自体の消去は保証しない。

## ローカル試験

作業場所は `apps/mobile`。署名鍵の使用や実機導入が必要な場合は承認後に実行する。既存アプリの有無と試験データへの影響を先に確認し、既存データを初期化しない。`flutter test` は既定で統合試験後にアプリをアンインストールするため、端末のデータを保持する試験では `--no-uninstall` を指定する。

```powershell
flutter test --no-pub test/features/chat/data/dio_ai_chat_client_test.dart test/features/calling/data/closed_test_call_client_test.dart test/features/feedback/data/feedback_consent_interceptor_test.dart
flutter test --no-pub --no-uninstall integration_test\closed_test_transport_test.dart -d <device>
flutter test --no-pub --no-uninstall integration_test\sqlcipher_storage_device_test.dart -d <device>
flutter test --no-pub --no-uninstall integration_test\sqlcipher_persistence_test.dart -d <device>
```

模擬通信の通話試験は音声を録音しない。SQLCipherの試験では専用一時ファイルで別接続・別isolateの競合、例外後の再取得、保留の比較削除を確認する。OS再起動や移行の試験は下記に分ける。

`integration_test\safe_area_device_test.dart` は、端末のDPR・安全領域をそのまま使い、幅360以下・高さ700以下の論理ピクセルと文字拡大を前提に4言語を検査する。OSキーボードの表示を確認した上で合成文字を入力欄に設定するため、IMEによる文字入力・変換の試験ではない。端末設定を変更する場合は事前の画面サイズと文字倍率を記録し、試験後に元の設定へ戻す。既存アプリの上書きや削除を避けるため、必要に応じて試験用IDを使った一時複製で実行する。

同意撤回の書込み失敗後、実際に別プロセスを起動する試験は、既存の対象アプリの状態を確認したうえで、同じ試験IDを両段階に渡す。試験用ファイルのみを使用し、検証終了時に削除する。保存失敗は注入した模擬障害であり、OSバックアップ復元の試験ではない。

```powershell
$device = 'emulator-5554'
$id = [guid]::NewGuid().ToString('N')
flutter test --no-pub --no-uninstall --dart-define=CONSENT_RESTART_STAGE=prepare --dart-define="CONSENT_RESTART_TEST_ID=$id" integration_test\consent_process_restart_test.dart -d $device
if ($LASTEXITCODE -eq 0) {
  adb -s $device shell am force-stop app.halolang.mobile
  if ($LASTEXITCODE -eq 0) {
    flutter test --no-pub --no-uninstall --dart-define=CONSENT_RESTART_STAGE=verify --dart-define="CONSENT_RESTART_TEST_ID=$id" integration_test\consent_process_restart_test.dart -d $device
  }
}
```

上記の `integration_test\consent_process_restart_test.dart` を `integration_test\consent_app_db_process_restart_test.dart` に置き換えて、別の新しい試験IDでも両段階を実行する。後者は実アプリと同じ設定DB実装を専用ディレクトリに作り、撤回の書込み失敗を注入する。実際の全面書込み障害やOSバックアップ復元ではない。

## 送信内容の照合

| 契機 | アプリから自前の検証環境へ渡す内容 | 確認方法 |
|---|---|---|
| チャットの明示送信 | HTTPSで端末トークン、要求・会話・相手・メッセージのID、本文、履歴、言語、声、モード、該当時は職業・場面と復習語彙ID | トークン取得中・401後の同意撤回で次のPOSTなし。タイムアウト時は自動再生成なし |
| 通話開始 | HTTPSで端末認証と許可発行、WSSでトークン・通話ID・許可・冪等キー、言語、モード、声、振り返り有無 | マイク拒否・同意拒否・許可失効で音声送信なし |
| 通話中 | WSSで音声、入力消去、再開・終了通知 | 撤回時に送信・再生停止。振り返り無効時の利用者字幕を拒否 |
| 終了後の回復 | HTTPSで認証と通話IDを用いた状態照会・停止依頼 | 停止と精算または未開始が確定するまで保留を維持。本文・音声の再送なし |
| 振り返り生成を依頼した時 | HTTPSで端末トークン、利用者の発話テキスト、言語、モード、確認区分、日次のみ日付。通話の日次評価も文字起こしを送り、音声を再送しない | 個別・チャット日次・通話日次それぞれで端末認証中の撤回時は送信0回、401後の再認証中の撤回時は初回の1回のみ。同意読込失敗でも次のPOSTなし |

外部処理先、目的、保持・削除の申告は[申告案](../../../docs/plans/closed-test-legal-data-safety-review.md)と実際の中継設定を照合する。保留は会話履歴の保持期限で消去しない。

## 承認後の実機と安全性

1. 配布候補では承認済みの公開HTTPSと、通話対象時のみ `wss://<承認済みホスト>/v1/calls/qwen` を使う。ローカルCA、ADB転送、開発端末IDを使用しない。振り返りは `ENABLE_CHAT_FEEDBACK` の対象可否を確認し、無効時は生成要求がないことも照合する。
2. 旧保留ありの更新では、初期化時に共通排他の下で専用DBへ複製し、停止・精算済みまたは未開始を照会で確認できるまで新規発行を拒否する。旧値の退役は旧版からの書き込みが終了した配布構成でのみ行う。専用DBと旧値の競合、鍵とDBの片方欠落、補助ファイルだけが残る復元では、既存値を消去せず新規発行0件を確認する。共通排他、旧版の書き込み終了、停止・精算照会と中断後の復旧は実機で未受入。
3. 発話終端検出の暫定条件に対し、合成入力で有音99・100・101ms、後続無音399・400・401msを組み合わせる。無音のみ、持続雑音、短い相づち、途中の間、連続発話も試す。フレーム分割位置を変え、確定回数、発話欠落、二重応答、未承認再生、停止後の送信を記録する。閾値は中継版と照合し、実音声評価は[安全性評価計画](../../../docs/security/call-safety-evaluation-plan.md)の承認後に分けて行う。

- 同一のPlay配布版でPC・USBを外し、新規導入、更新、OS再起動、通信断後の再起動を試す。鍵喪失・バックアップ復元・端末移行は検証専用端末で行い、未解決の保留を空扱いにしない。
- 会話90日、学習記録180日の各境界と前後1msを照合する。90日ちょうどは保持、180日ちょうどは非表示。削除中の切断と再試行で古いデータが復活しないことを確認する。
- 音声は許諾済みの評価資料を用い、[単独運営・AI補助の評価計画](../../../docs/security/call-safety-evaluation-plan.md)に従い、ja・en・zh-Hans・koごとに危険100件以上、安全100件以上を評価する。重大見逃しがあれば停止。誤検知3%以下、検査追加遅延P95が1.5秒以下、発話終了から再生開始までのP95が3秒以下は従来の受入案であり、評価計画では目標値が未確定のため、評価開始前に責任者が整合・確定する。
- 証跡は候補版、OS、試験ID、言語、母数、合否、失敗段階、エラー種別、集計遅延、担当、追試結果に限定する。本文・音声・資格情報は記録しない。

## 2027-01-02 端末データの照合・承認済み方針と未決事項

以下はコードの照合結果であり、OSバックアップ復元・配布物の受入結果ではない。

| 対象 | 現在の保存先・削除 | 設計との差・確認事項 |
|---|---|---|
| 会話・通話文字履歴、個別振り返り | `no_backup/conversations.sqlite`、SQLCipher。会話は最終更新から90日を超えると非表示、起動・復帰時に削除。個別振り返りは会話削除に連動 | 90日ちょうどは保持。期限前削除と全削除あり。削除失敗時の再試行と非表示を物理消去の成功と混同しない |
| 日次振り返り | 同じ会話DBの `daily_feedbacks`。生成から90日ちょうどで非表示・起動／復帰時の削除対象。日次単位の明示削除と全会話削除に連動 | 全会話削除より前に始まった日次生成の遅延結果は同じDBインスタンスで再保存を拒否する。個別会話削除への連動は未決、未実装 |
| 職業別学習記録 | 新規保存先はバックアップ除外先の平文 `learning_records.sqlite`。最終利用から180日ちょうどで非表示・削除。個別・全件の期限前削除あり | 旧 `app.sqlite` は照合済みコピー後に対象テーブルだけ削除・ページ整理。失敗・版不明・復元競合では学習記録のDI公開を行わない。実DB・両OS復元は未受入 |
| 設定・プロフィール・同意 | `app.sqlite` の `settings`。旧Secure Storageからの移行あり | 商用移行の消去対象外。DB全体の削除で代替しない |
| DB関連ファイル・鍵 | 会話DB・学習DB・移行排他ファイルとそのWAL・SHM・journalは同じ除外先。学習DBは従来の符号化記録とスキーマを再利用し新規暗号鍵なし。会話鍵はSecure Storage、iOSは `first_unlock_this_device`・同期なし。Androidはsharedprefを旧バックアップ・cloud-backup・device-transferから除外 | 学習専用DBのsettingsテーブルには移行方針マーカーだけを保存し、利用者の設定・プロフィール・同意は移さない。OS一時ファイル、旧バックアップ、各OEM移行、iOS Keychainの実挙動は未受入。設定だけで既存バックアップの消去を保証しない |
| 通話の開始保留・削除保留 | 開始保留は専用SQLCipher DB・旧Secure Storage、排他ファイルは除外先。履歴削除時の停止未確認は新規通話を保留 | 通常履歴と異なる安全確認用記録。90日・商用移行を理由に未精算情報まで削除しない。停止・精算の照合後に解除する |

バックアップ除外先のネイティブ呼出しがnull・空・相対パス・例外を返した場合、会話DBの永続化に別の保存先を使わない。これはパスの検証であり、OSが実際に除外したことの証明ではない。

### 承認済みの分離方式と残る商用移行判断

2027-01-02に責任者は「学習記録の専用DB分離と設定等のバックアップ維持」「日次結果は生成から90日で削除、全会話削除にも連動」を選択した。個別会話削除で日次集約を消すかどうかは未決。

1. **コピーと除去**：起動時に除外先の共有SQLite排他を取得する。専用DB内のトランザクションでコピーと`v1:copying`マーカー・内容フィンガープリントを確定し、全行一致を検証する。元DBの別トランザクションで再照合し、学習記録だけの削除と`v1:copied`を確定する。`secure_delete`、ファイルDBのDELETEジャーナルモード確認、`VACUUM`、WALのcheckpoint成功後に元DB・専用DBの完了マーカーを保存する。これは複数DBを一括原子更新する仕組みではなく、永続状態に基づく再試行方式。
2. **失敗と版**：途中失敗・コピー不一致・既知以外のスキーマ／方針版・破損では、ファイルを作り直さず学習記録の利用を封止する。商用DBへテスト構成から追記するなど、由来が混在する構成切替も許可しない。移行完了後に旧DBへ記録が戻った場合も再取込み・上書き・自動消去しない。復元と旧版の再書込みを安全に区別できないため、競合解消の責任者判断と実機受入が必要。
3. **商用初回**：明示的なテスト構成で新規作成された専用DBには`closedTest`を保存する。商用構成ではその対象行だけをトランザクションで削除し、旧ページとWALの整理が成功してから`commercial`として利用を許す。整理中断は次回再試行する。由来のない旧DBから移した記録は`legacyUnknown`であり、テスト由来と推測しない。由来不明・開発由来の商用利用／消去は封止し、対象版・判定方法の判断を待つ。
4. **会話DB**：スキーマ版とは別に、暗号化DBヘッダーの`application_id`へ版付きの由来・商用消去中状態を保存する。新規の空DBだけを現在の構成の由来とし、既存行のある無印DBは由来不明として扱う。商用構成では確認済みテスト由来の会話・メッセージ・個別／日次結果を同一トランザクションで消去し、ページ／WAL整理後のみ完了にする。未知版・由来不明・鍵欠落／不一致・関連ファイルだけの残存は破棄せず利用を封止する。起動時の共有排他、実ヘッダーとWALの保存・復旧は実DB・両OSで未受入。
5. **対象外と未完**：設定・プロフィール・同意と通話精算保留は消さない。移行失敗時に旧学習記録が元DBへ残る場合、その間のOSバックアップまで除外できたとは扱わない。既存バックアップ・未更新端末の消去を保証しない。旧バックアップ／旧版再書込みとの競合解消、由来不明の商用移行、フラッシュ記憶装置の物理消去やOS一時ファイルまでの実証は別の判断・受入。

**個別会話削除と日次結果の未決事項**：日次表は日付×種類で、元会話ID一覧を保持していない。日付だけで日次全体を消すと同日の他会話も失う。正確な対象特定には会話IDの由来情報追加・既存結果の扱いが必要で、部分除去には残りの会話からの再計算も必要になる。日付・タイムゾーン・複数日に跨る会話・通話セッションIDと履歴IDの対応、他会話を含む集約の全削除か再計算かを責任者が選ぶまで、個別削除への連動を追加しない。

### 承認後の両OS受入手順

検証専用のAndroid／iOS実機と合成データで行う。バックアップ・復元・端末移行・実サービスの操作には個別承認が必要。現行の利用者端末やエミュレーターを初期化しない。

1. 候補の版・構成・文書版、OS、端末種別、試験ID、承認範囲を揃える。設定・プロフィール・同意と、期限前後1msの会話・通話文字履歴・学習記録、日次振り返り、未精算保留を別々に合成する。証跡に本文・鍵・端末IDを出さない。
2. 新規バックアップからの復元と端末間転送を別々に行い、対象DB・補助ファイル・鍵が戻らないことを確認する。Androidは旧方式／12以降のクラウドと端末間転送、iOSはiCloud／暗号化したコンピューターのバックアップ／端末移行を区別する。
3. 除外設定導入前のバックアップからの復元も別条件で試す。復元された古いテストDBが商用版で初めて使われる前に消去または封止され、設定・プロフィール・同意は失われないことを確認する。
4. マーカーなし・未知版・DB破損・鍵欠落・WAL／SHMのみ・空き容量不足・削除中終了・DBごとの部分成功を注入する。対象の非表示・再保存封止・次回の再試行、対象外テーブルの保持を確認する。ファイル全体の消去を成功条件にしない。
5. 通話停止・精算が未確認の状態で履歴を削除し、本文が再保存されず新規通話が保留されること、照合完了後のみ復旧することを確認する。既存保留を消して新規通話を通す復旧は禁止する。
6. アンインストール／再インストールの試験は専用端末・専用IDのみで行う。旧バックアップと未更新端末のデータは消去保証の対象外として区別する。

## 配布・運用の未受入条件

- 署名なしの `testReleaseConnection` とdebug Manifest検査は、署名済みAAB・release Manifest・Play導入の受入ではない。アプリ／API／中継の版と設定、法務・同意版、モデル／ZDRの受入、サーバー利用枠を同一候補として揃える。`approvedLegalVersion = null` と既存停止を維持する。
- 無人時のコスト超過・監視喪失・通知失敗での自動停止、稼働中通話への伝搬、精算・削除との整合、証拠確認後の手動復旧は実サービスで未受入。ローカル模擬試験を運用成功としない。
- 社内目標は実参加5人以上・4言語各3会話以上・14日以上。一方、対象個人アカウントの製品版申請要件は12人以上の直近14日連続オプトインであり、実際のConsoleの適用条件は確認待ち。5人目標を申請条件の充足と扱わない。
- 重大事故時は対象機能・配布・招待を止め、是正・再検証後に14日観察をやり直す。署名・AAB・Play操作・招待・実購入・実AI／音声送信をこの手順だけで実行しない。

## 2027-01-02 分離・保持変更のローカル検証記録

Windows、Flutter stable 3.44.0。SQLCipher DLLはApplication Controlの4551で遮断される環境のまま、設定変更・別ライブラリへの置換・迂回は行っていない。以下のFlutterコマンドの作業場所は `apps\mobile`。

```powershell
flutter analyze --no-pub
flutter test --no-pub --reporter expanded test\core\storage\learning_record_separation_test.dart test\core\storage\conversation_storage_policy_test.dart test\core\storage\conversation_unreadable_storage_test.dart test\core\storage\daily_feedback_retention_test.dart test\features\feedback\data\local_feedback_retention_failure_test.dart test\app\di\dependencies_validation_test.dart test\core\storage\no_backup_directory_test.dart
```

最終解析は問題なし。対象試験は**35件成功・1件スキップ・失敗0件**。スキップは別の検証構成専用の利用権試験。移行のコピー・変更競合・整理中断・コピー先欠落・未知版・復元競合・商用初回・由来の混在拒否、鍵欠落と関連ファイルの保持、日次の境界・読込失敗・全削除中の遅延読込、DIの保存先境界を模擬／合成ファイルで検証した。初回解析の型指定2件とMocktailのトランザクション型不一致による6件の失敗は修正後に再試験した。

```powershell
flutter test --no-pub --reporter expanded test\core\storage\learning_record_separation_database_test.dart test\features\feedback\data\local_feedback_repository_test.dart test\features\chat\data\drift_chat_session_repository_test.dart
```

これは**成功0件・失敗15件**。15件すべてでDLLの4551を確認し、実DBの処理本体を受入できていない。分離のSQLトランザクション／トリガー障害、日次の物理期限削除・全削除・遅延生成の再保存拒否を成功扱いしない。既知の遮断を反復せず、最終候補の実DB受入は許可済み環境で再開する。

変更Dartは `dart format` を実施済み。スキーマの生成対象は追加しておらず、生成コードは手編集していない。`integration_test\sqlcipher_storage_device_test.dart` に分離の実DB試験を接続し、`integration_test\sqlcipher_persistence_test.dart` に鍵不明時の非破棄と実ヘッダー・商用消去の確認を追加したが、端末接続がないため今回の実行は未実施。OSバックアップ／移行・クラッシュ／プロセス再起動・実機・最終候補の全体試験・署名済み配布物の受入とは別である。

### 日次通話集約の保持延長に対する追加修正

新しい通話結果を追加しても、既存の説明の期限を延長しない。集約全体の保持起算日は、含まれる各セッションの最古生成日時とする。このため、後から加わった結果も最古結果と一緒に90日より早く削除される場合がある。期限後に残ったセッションだけを再集約する方式や、未決の個別会話削除への連動は導入していない。

- 新しい集約は最古日時を保存する。旧行についても、行・集約・各セッションの日時を照合し、最古日時から90日に達していれば、物理削除前でも読み込み・既存結果の再利用を許可しない。
- 起動／復帰時には旧行の保持起算日を短縮してから期限削除する。補正は読み込み時の主キー・JSON・旧起算日がすべて一致する行に限るため、並行する上書き・削除を取り消さない。SQLiteのJSON拡張や新しいスキーマには依存しない。
- 生成待ち中に旧集約が期限を迎えた場合、旧内容を新しい集約へ持ち越さない。新しく受け取った結果自身の生成日が期限切れ・未来の場合も、保存・返却を拒否する。
- セッション集合の欠落・空集合、不正／未来／不明な生成日など、保持起算日を判断できない通話行は表示を封止する。追加レビュー後は自動削除からも除外し、削除未解決として失敗を返す（下記）。非表示を物理削除成功と扱わない。

同じWindows／Flutter環境で、以下を実行した。Dart変更6ファイルの `dart format` は最終実行で変更0、解析は問題なし。

```powershell
flutter analyze --no-pub
flutter test --no-pub --reporter expanded test\core\storage\learning_record_separation_test.dart test\core\storage\conversation_storage_policy_test.dart test\core\storage\conversation_unreadable_storage_test.dart test\core\storage\daily_feedback_retention_test.dart test\features\feedback\data\local_feedback_retention_failure_test.dart test\features\feedback\data\local_call_feedback_retention_test.dart test\app\di\dependencies_validation_test.dart test\core\storage\no_backup_directory_test.dart
```

**40件成功・1件スキップ・失敗0件**。新規の模擬回帰5件は、追加による期限非延長、90日直前／到達、外側日時だけが新しい既存行の非表示・削除補正、生成待ち中の期限到達、不正／未知の生成日時の封止、新規結果自身の期限切れ／未来を扱う。スキップは従来と同じ別構成専用の利用権試験。

```powershell
flutter test --no-pub --reporter expanded test\features\feedback\data\local_feedback_repository_test.dart --plain-name '通話集約'
```

新規実DB回帰2件は**成功0件・失敗2件**。両件ともSQLCipher DLLのApplication Control 4551で初期化できず、旧行の実SQL補正・期限削除、および上書き／削除との競合防止は未受入。遮断の迂回・設定変更は実施していない。既存の実DB15件の遮断も解消しておらず、許可済み環境での実DB・最終候補全体の検証が再開条件である。

### 追加レビュー：保存・削除競合と起算不能行

集約関数自体はセッション内の最古生成日時を返すが、既存行または既存集約の保持起算日がさらに古い場合も、その短い期限を失わないようにした。新規保存の `createdAt` には `aggregate.createdAt` を流用せず、再利用する既存集約の保持開始時刻と新規結果の生成日時の最小値を明示して保存する。

- 削除バッチが旧行を読み込んだ後に保存が完了し、補正CASが不一致になっても、新しい行自身が最古の起算日を持つため、同じバッチの期限削除対象になる。セッション内の日時由来と既存集約の日時由来の2通りを模擬した。
- 保存の完了待ち中に期限を迎えた場合も、呼び出し元へ期限切れの説明を返さず利用不可にする。
- `dailyFeedbackRetentionStart == null` の**日次通話行**は、本文を非表示にするだけでなく自動保持削除から除外する。外側の起算日が古いという理由だけでは破棄しない。判定できる行の削除を先に行った場合も、起算不能行が残れば保持処理は未解決の失敗を返し、既存の保持管理から一般的な失敗として記録・再試行される。本文・日時・識別子はログに出さない。
- 不正JSON、セッション集合の欠落、非正数／不明／未来の日時などは推測修復しない。未来日時が自然に判定可能になる場合を除き、対象が**無期限に残り得る未解決状態**であり、90日以内の物理削除成功やリリース受入済みとは扱わない。
- 復旧可能性の判定、信頼できる起算日の復元根拠、修復／強制削除を決める責任者・権限・本人確認・解消期限・受入証跡は未確定。別途決定するまで由来不明の行を勝手に破壊しない。既決の利用者による全履歴削除は日次結果も含むが、今回その操作を自動実行する仕組みや個別会話削除への連動は追加していない。

同じWindows／Flutter環境・作業場所 `apps\mobile` で実行した最終コマンド：

```powershell
dart format lib\features\feedback\data\local_feedback_repository.dart lib\core\storage\daily_feedback_retention.dart lib\core\database\conversation_database.dart test\core\storage\daily_feedback_retention_test.dart test\features\feedback\data\local_call_feedback_retention_test.dart test\features\feedback\data\local_feedback_repository_test.dart
flutter analyze --no-pub
flutter test --no-pub --reporter expanded test\core\storage\learning_record_separation_test.dart test\core\storage\conversation_storage_policy_test.dart test\core\storage\conversation_unreadable_storage_test.dart test\core\storage\daily_feedback_retention_test.dart test\features\feedback\data\local_feedback_retention_failure_test.dart test\features\feedback\data\local_call_feedback_retention_test.dart test\app\di\dependencies_validation_test.dart test\core\storage\no_backup_directory_test.dart
flutter test --no-pub --reporter expanded test\features\feedback\data\local_feedback_repository_test.dart --plain-name '通話集約'
```

整形は6ファイル変更0、解析は問題なし。模擬／合成ファイル試験は**43件成功・1件スキップ・失敗0件**。新たな3件は、既存行のさらに古い起算日の継承と、セッション／集約由来の最古日時を持つ保存と削除の競合。既存試験も強化し、起算不能行の外側日時が180日前または未来でも、推測削除せず未解決を返すことを確認した。

最後の実DB回帰は**成功0件・失敗4件**。4件すべてSQLCipher DLLの4551で初期化できず、実SQLの補正・CAS・検証済み通話だけの削除・起算日を引き継ぐ保存は未受入。設定変更・遮断迂回・別ライブラリへの置換は行っていない。許可済み環境での実DB検証と、起算不能行の扱いの責任者判断は別々の再開条件であり、どちらも模擬試験の成功で代替しない。

### 追加確認：チャット日次行の不正な保持日時

直前までの期限処理は通話行だけを検査していたため、チャット日次行の未来の `createdAt` は非表示でも未解決として報告されず、非正数の日時は一括削除される余地もあった。保持処理の読み込みを日次全行へ変更し、チャット・通話を別々に、保持日時を検証できた日付だけ期限削除へ渡すよう修正した。

- チャット日次行の未来・ゼロ・負数の日時は書き換えず、自動削除から除外し、正常な行を削除した後で未解決を返す。通話と同じ日付の行でも、種類をまたいで削除許可を流用しない。
- チャットは従来どおり外側の生成日時だけを保持判定に使う。別の意味を持つJSON内容・モデル構造の検証には範囲を広げていない。
- 不正日時の復元根拠や強制削除は未決のまま。無期限に残り得る未解決を、90日期限での物理削除成功と扱わない。通常の期限切れ行の削除は妨げない。

変更は `lib\core\database\conversation_database.dart`、`lib\core\storage\daily_feedback_retention.dart`、関連試験3ファイル（下記の整形対象）、および本文書。同じWindows／Flutter環境、作業場所 `apps\mobile`：

```powershell
dart format lib\core\storage\daily_feedback_retention.dart lib\core\database\conversation_database.dart test\core\storage\daily_feedback_retention_test.dart test\features\feedback\data\local_call_feedback_retention_test.dart test\features\feedback\data\local_feedback_repository_test.dart
flutter analyze --no-pub
flutter test --no-pub --reporter expanded test\core\storage\learning_record_separation_test.dart test\core\storage\conversation_storage_policy_test.dart test\core\storage\conversation_unreadable_storage_test.dart test\core\storage\daily_feedback_retention_test.dart test\features\feedback\data\local_feedback_retention_failure_test.dart test\features\feedback\data\local_call_feedback_retention_test.dart test\app\di\dependencies_validation_test.dart test\core\storage\no_backup_directory_test.dart
flutter test --no-pub --reporter expanded test\features\feedback\data\local_feedback_repository_test.dart --plain-name 'チャット日次の不正日時'
```

整形済み、解析は問題なし。模擬／合成ファイル試験は**44件成功・1件スキップ・失敗0件**。新規模擬1件では、未来・ゼロ・負数のチャット行の保持と未解決報告、90日到達の正常なチャット／通話行の削除、90日直前の正常行の保持を混在させて確認した。

新規実DB1件は**成功0件・失敗1件**。SQLCipher DLLのApplication Control 4551で初期化できず、チャット日時の検証済み集合を用いた実SQL削除は未受入。既存の実DB遮断も未解消であり、既知の4件は再実行していない。遮断回避・設定変更は実施せず、許可済み環境での実DB受入と不正日時の扱いの責任者判断を引き続き再開条件とする。
