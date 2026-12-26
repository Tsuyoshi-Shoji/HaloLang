# 未確定事項・今後の検討事項

最終整理日：2026-12-14（ストア掲載決定事項との整合）

## この文書の使い方

- `docs/` 配下の設計書・画面仕様書に残る、決定・詳細化・確認が必要な事項を分野別にまとめた備忘録。各項目のリンク先も併せて確認する。
- `[ ]` は未解決を示す。ここに記載した順序は優先順位や実施期限の確定を意味しない。
- 決定した際は、この一覧だけでなく関連する設計書・画面仕様書を更新する。既存文書に残る古い「未確定」の記載も整理する。
- 商用公開のGo/No-Go状態・担当・証跡は[リリース判定チェックリスト](./plans/release-readiness.md)を単一台帳とし、決定済み方針・開示根拠・詳細条件は[ストア掲載・開示ワークシート](./plans/store-listing-disclosures.md)を参照する。

## 決定済みの主な事項

- 生年月日は収集せず任意の端末内表示に限る。職業は初期設定・設定から任意に選択でき、職業別シナリオ チャットまたはPremium職業別シナリオ通話時だけ職業コードと場面IDをサーバーへ送る。表示名はニックネーム可、プロフィール画像は任意で端末内だけに保存する。［[共通モデル](./architecture/005_shared-models-design.md)、[017 職業別学習 設計](./architecture/017_occupation-learning-design.md)］
- 職業別シナリオチャット・学習記録はStandard / Premium、Premium職業別シナリオ通話も初版で提供する。学習記録は本文なし・最終利用から1年で自動削除。表現力トレーニングは初版対象外。コンテンツのネイティブ確認・専門家レビューは行わない。［[017 職業別学習 設計](./architecture/017_occupation-learning-design.md)、[SCR-110](./feature/110_occupation-learning/110_screen-spec-occupation-learning.md)］
- 利用者アカウントを設けず、プロフィール・設定・会話履歴・学習記録はローカル DB に保存する。会話は最終更新から90日、学習記録は最終利用から1年で自動消去し、個別・全件削除を提供する。プロフィール・設定・学習記録は同一 OS バックアップ対象、会話 DB はバックアップ除外。［[015 システム構成](./architecture/015_system-architecture.md)、[007 ローカル保存](./architecture/007_local-chat-storage-design.md)］
- チャットの画像・添付送信は初期対象外。任意の会話フィードバックは文法を含む5軸で表示し、総合的な語学力・学習レベルは判定しない。［[フィードバック設計](./architecture/011_conversation-feedback-design.md)］
- 初版は日本向け18歳以上。UI 表示言語は OS の設定に従い、学習対象言語とは分ける。［[ストア掲載・開示](./plans/store-listing-disclosures.md)、[共通部品](./feature/999_common/999_sceeen-spec-common.md)］
- アカウント削除処理は設けない。匿名サーバー記録に関する個人情報請求は問い合わせフォームとアプリ発行の請求コードで受け付ける。無音保留で音声接続の停止が確認された期間は月間通話枠を消費しない。［[データ取扱い一覧](./security/data-handling-inventory.md)、[価格試算](./strategy/pricing-simulation.md)］

## 1. プロフィール・共通モデル

- [ ] プロフィール・設定・学習記録を含むローカル DB の暗号化、会話 DB とのバックアップ分離、同一 OS 復元時の暗号鍵・期限処理を両 OS で検証する。画像形式・サイズ・送信範囲は決定済み。［[共通モデル](./architecture/005_shared-models-design.md)、[端末内保存](./architecture/007_local-chat-storage-design.md)、[プロフィール設定](./feature/090_setting/091_screen-spec-setting-changes.md)］
- [ ] `ProfileCubit` / `EntitlementCubit` の決定済みの更新タイミングと、利用権未確認時・プロフィール初期化途中の再起動を検証する。［[Bloc 設計](./architecture/003_state-management-design.md)、[設定](./feature/090_setting/090_sceen-spec-setting.md)］
- [ ] プロフィールの保存・読み込み失敗時のローカライズ文言を整備し、設定画面の読み込み・再試行と変更なし時の保存ボタンを両 OS で検証する。［[プロフィール設定](./feature/090_setting/091_screen-spec-setting-changes.md)、[設定](./feature/090_setting/090_sceen-spec-setting.md)］

## 2. プラン・利用権・課金

- [ ] Standard ¥1,480 / 月、Premium ¥2,680 / 月、月額のみ、Premium 3日間無料体験（Standard機能を含む）のストア商品設定・自動更新・適用資格を[P0-08](./plans/release-readiness.md)に従って検証する。試用資格・購入権利をiOS / Android間で共有しない。［[課金設計](./strategy/monetization-design.md)、[サブスクリプション](./feature/090_setting/092_screen-spec-subscription-setting.md)］
- [ ] Freeのチャット回数に固定の利用者向け上限を設けず、原価・濫用対策をサーバー側で検証する。Freeの1日20往復は内部見積もりであり保証上限ではない。Premium通話は月間900分、毎月1日00:00 JST更新・繰越なしの強制と案内を検証する。［[課金設計](./strategy/monetization-design.md)］
- [ ] プラン変更・期限切れ後も既存の学習設定・履歴を保持する決定について、権利対象外の利用制御と案内をサーバー・画面で検証する。［[プロフィール設定](./feature/090_setting/091_screen-spec-setting-changes.md)、[共通モデル](./architecture/005_shared-models-design.md)］
- [ ] 利用権 API の公開項目、取得失敗・再取得、ストア商品との対応を設計する。利用権の正と購入検証はサーバー側という方針を維持する。［[共通モデル](./architecture/005_shared-models-design.md)、[課金設計](./strategy/monetization-design.md)］
- [ ] 購入・復元、プラン変更、解約の導線と状態遷移、復元ボタンの位置を詳細化する。現在のプラン表示、制限項目の案内、購入後の検証未完了表示は画面仕様に定義済み。［[プラン詳細](./feature/090_setting/095_screen-spec-plan-detail.md)、[プロフィール設定](./feature/090_setting/091_screen-spec-setting-changes.md)］
- [ ] ストアの商品・料金とサーバーのプラン条件・契約情報の取得・部分障害を検証し、利用者向けの特徴文言を確定する。［[サブスクリプション](./feature/090_setting/092_screen-spec-subscription-setting.md)］
- [ ] ストアの商品 ID・グループ・商品レベル、購入変更・復元時の紐付け、ストア通知の認証・再試行・監視、購入情報の保持範囲を設計し、各ストアの要件を検証する。［[課金設計](./strategy/monetization-design.md)］
- [ ] 本番候補の音声 API と利用量を実測し、無料枠・価格・公平利用条件の前提となる原価と利益率を検討する。［[課金設計](./strategy/monetization-design.md)］

## 3. 認証・データ・API

- [ ] 匿名端末 ID の生成・保存・再インストール後維持・リセット、短期 token、アプリ真正性確認、購入状態との結合、匿名記録の90日失効を PoC と負荷・誤検知テストで確定する。端末フィンガープリントは使用しない。［[015 システム構成](./architecture/015_system-architecture.md)、[006 チャット API 契約](./architecture/006_chat-data-api-contract.md)］
- [ ] SQLCipher 採用可否と DB キー保護の PoC、iOS / Android の選択的バックアップ・鍵復元テストを行う。会話は最終更新から90日、学習記録は最終利用から1年で削除する。［[端末内チャット保存設計](./architecture/007_local-chat-storage-design.md)、[技術スタック](./tech-stack.md)］
- [ ] チャット API の初期上限の原価・負荷実測、24時間の冪等記録と利用量仮予約、token 再発行時の精算を検証する。画像・添付送信は初期対象外。通話セッションの状態・終了・再接続を別途設計する。［[チャット API 契約](./architecture/006_chat-data-api-contract.md)、[一時セッション](./architecture/010_ephemeral-session-api-contract.md)］
- [ ] 初期 AI 相手8候補（4言語 × 2種類の声）の音声対応・品質、汎用アバター、メタデータ API と ID の廃止・移行を検証する。既定の声とランダム通話の候補条件は決定済み。［[AI 会話設計](./architecture/012_ai-conversation-design.md)、[通話相手一覧](./feature/070_call-list/070_sceeen-spec-call-list.md)］
- [ ] 4言語 × 2モード × 2種類の声の16設定で、チャット・通話の応答品質と自然さを検証する。テキスト用 LLM、Realtime 音声モデル、プロンプトの版管理・運用方法を確定する。［[AI会話設計](./architecture/012_ai-conversation-design.md)、[技術スタック](./tech-stack.md)］
- [ ] サーバー側のデータ・API とアクセス制御、購入処理の冪等性、物理キー、機微な識別情報の保持期間を設計する。［[課金設計](./strategy/monetization-design.md)、[セキュリティ原則](./security/security-principles.md)］
- [ ] ログイン不要フォームの個人情報請求コードについて、発行・照合・偽造/再利用防止・請求者確認・完了案内を設計し、問い合わせ（30日）と匿名サーバー記録（最終利用から90日）の保持・削除を検証する。［[データ取扱い一覧](./security/data-handling-inventory.md)、[ストア掲載・開示](./plans/store-listing-disclosures.md)］
- [ ] 匿名端末 ID が再インストール後に失われる場合の利用枠再取得可能性、購入証明の再利用防止、IP 等の濫用対策と誤検知を検証する。利用者個人の一意識別を保証しないこと、端末フィンガープリントを使わないことを維持する。［[015 システム構成](./architecture/015_system-architecture.md)、[ストア掲載・開示ワークシート](./plans/store-listing-disclosures.md)］
- [ ] 既存アプリの Riverpod 雛形を、採用理由を説明したうえで `flutter_bloc` / `get_it` に移行し、起動・テスト・依存関係を整合させる。現状の解析・テスト失敗は生成設定と確認する。［[技術スタック](./tech-stack.md)］

## 4. 会話・音声・画面操作

- [ ] チャットの画像・添付送信のない画面イメージを更新し、その他メニュー・絵文字入力・再試行の画面動作を検証する。［[チャット](./feature/060_chat/060_sceeen-spec-chat.md)］
- [ ] 通話相手一覧の読み込み・空・失敗時の表示、ランダム通話の候補条件と権利対象外の場合の案内を実装・検証する。［[通話相手一覧](./feature/070_call-list/070_sceeen-spec-call-list.md)］
- [ ] AWS中継経由のQwen Realtime通話を実装する。Premium権利・月間900分の認可と精算、通常通話・職業別シナリオ通話、切断時回収を設計・検証する。利用者音声の生成前とAI音声の再生前に安全性検査を行い、失敗・タイムアウト・対応範囲の不一致はfail closedとする。受入・法務・セキュリティ・ストア審査が完了するまで初版を公開しない。［[015 システム構成](./architecture/015_system-architecture.md)、[AI 安全性](./security/ai-safety-design.md)、[通話中](./specifications/screen-spec/080_calling/080_sceeen-spec-calling.md)］
- [ ] 会話フィードバックの5軸・材料不足・生成 API・初回説明・保存／削除は設計済み。提供プラン・上限・再生成時の精算、4言語の品質・公平性・安全性を公開前に検証する。［[会話フィードバック設計](./architecture/011_conversation-feedback-design.md)、[結果画面](./feature/100_feedback/100_screen-spec-feedback.md)］
- [ ] チャットは表示前モデレーションを維持する。通話は手動ターン方式で、Qwen Realtime の入力文字起こしを OpenAI Moderation で検査し、合格後だけ応答を生成する。応答テキストも再生前に検査し、合格まで音声全体を保持する。検査失敗・タイムアウト時の fail-closed を4言語・実機で検証・開示する。［[AI 安全性・通報設計](./security/ai-safety-design.md)、[通話中](./specifications/screen-spec/080_calling/080_sceeen-spec-calling.md)］
- [ ] 初版に含めるPremium職業別シナリオ通話のセッション設定・場面選択・認可・安全性・利用量契約を設計し、Qwen PoCと実装・受入を完了する。表現力トレーニング（段階3）は初版対象外。［[017 職業別学習 設計](./architecture/017_occupation-learning-design.md)、[通話中](./specifications/screen-spec/080_calling/080_sceeen-spec-calling.md)］
- [ ] 職業別シナリオの場面・語彙（17職業×5場面×4語彙、4言語）はネイティブ確認・業界経験者レビューを行わない決定のため、誤訳・不自然な表現・業界慣行との相違が残るリスクがある。問い合わせ時の修正手順と、職業ブロックによるトークン増加の4言語での実測を公開前に行う。［[017 職業別学習 設計](./architecture/017_occupation-learning-design.md)］
- [ ] 学習記録画面（SCR-110）とチャットの場面選択・場面カード・初回案内を実装し、画面イメージを作成する。職業の「該当なし」と未設定（選択しない）の表示文言を ARB で確定する。［[SCR-110](./feature/110_occupation-learning/110_screen-spec-occupation-learning.md)、[チャット](./feature/060_chat/060_sceeen-spec-chat.md)］

## 5. お問い合わせ・法務

- [ ] ログイン不要のWeb問い合わせフォーム＋専用APIを設計・実装し、匿名利用の濫用対策、匿名請求コード、運用権限、30日保持／削除、受付できない場合の窓口を検証する。旧アプリ内受付契約（014）は実装根拠にしない。［[受付設計（旧契約）](./architecture/014_contact-api-design.md)、[お問い合わせ](./feature/090_setting/094_screen-spec-contact.md)］
- [ ] 特定商取引法に基づく表記の事業者情報・必要な追加項目と、お問い合わせ案内をリンクにするかを決める。［[特定商取引法に基づく表記](./feature/090_setting/093_screen-spec-commercial-transaction-law.md)］
- [ ] 返品・キャンセルの文言、ストアの返金・自動更新・復元要件、販売時の法令・規約への適合を、運営責任者が法令・公的資料・各ストアの最新公式要件で確認し、根拠を[リリース判定チェックリスト](./plans/release-readiness.md)に記録する。不明点が解消できない場合は該当機能・販売を保留し、必要に応じて専門家へ相談する。［[特定商取引法に基づく表記](./feature/090_setting/093_screen-spec-commercial-transaction-law.md)、[課金設計](./strategy/monetization-design.md)］
- [ ] 初版の日本向け18歳以上・自己申告チェックについて、年齢レーティングと各ストアの最新要件を法務・ストアと確認する。生年月日は年齢確認のために収集しない。［[課金設計](./strategy/monetization-design.md)、[データ取扱い一覧](./security/data-handling-inventory.md)］

## 6. 画面イメージ・エラー案内

- [ ] SCR-095、SCR-ERR、SCR-100 の画面イメージを作成し、仕様と照合する。［[プラン詳細](./feature/090_setting/095_screen-spec-plan-detail.md)、[エラー案内](./feature/990_error/990_screen-spec-error.md)、[会話フィードバック](./feature/100_feedback/100_screen-spec-feedback.md)］
- [ ] AI相手の声選択と通話モード切替に合わせ、SCR-070 の画面イメージを更新する。［[通話相手一覧](./feature/070_call-list/070_sceeen-spec-call-list.md)、[AI会話設計](./architecture/012_ai-conversation-design.md)］
- [ ] エラー種別ごとの正式な案内文言、再試行を繰り返しても回復しない場合の案内を決める。［[エラー案内](./feature/990_error/990_screen-spec-error.md)］
- [ ] SCR-030・060・070・080・090・091・092・094 の旧画面イメージを、収集項目・画像送信なし・声・権限・字幕・振り返り・料金等の決定済み仕様に合わせて修正する。実装時は文章を正とする。［[初期設定](./feature/030_initial-settings/030_sceeen-spec-initial-setting.md)、[プロフィール設定](./feature/090_setting/091_screen-spec-setting-changes.md)、[サブスクリプション](./feature/090_setting/092_screen-spec-subscription-setting.md)］

## 7. 公開前の外部確認

- [ ] 外部 AI・匿名 API セッション・ストア・受付基盤のデータ保持、学習利用、処理地域、再委託を確認し、法務文書とストア申告に反映する。［[データ取扱い一覧](./security/data-handling-inventory.md)］
- [ ] 職業コード・場面IDの送信（職業別シナリオチャット・Premium通話のみ）と学習記録（本文なし・1年保持・削除方法）を、プライバシーポリシー・両ストアのデータ申告へ反映する。初回同意の告知バージョン変更要否は責任者が最新の法令・公的資料を確認し、判断根拠を[リリース判定チェックリスト](./plans/release-readiness.md)に記録する。不明点が残る場合は変更を保留し、必要に応じて専門家へ相談する。［[データ取扱い一覧](./security/data-handling-inventory.md)、[ストア掲載・開示](./plans/store-listing-disclosures.md)］
- [ ] 公開対象の機能について、[ストア掲載・開示ワークシート](./plans/store-listing-disclosures.md)の公開条件と各仕様書の未検証項目を満たし、未達の場合は公開しない。
