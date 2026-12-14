# HaloLang AIコミュニケーションアプリ 技術スタック定義

> **構成方針の更新**：現行目標は[システム構成設計](./architecture/015_system-architecture.md)、[チャット API 契約](./architecture/006_chat-data-api-contract.md)、[端末内チャット保存設計](./architecture/007_local-chat-storage-design.md)、[ストア掲載・開示ワークシート](./plans/store-listing-disclosures.md)を正とする。利用者アカウントを設けず、プロフィール・設定・学習記録・会話履歴は端末内のローカル DB に保存する。本書に残る Firebase / Cognito 利用者認証、サーバー会話履歴、アカウント削除 API は旧案であり、新規設計・実装の根拠にしない。管理者認証は別システムで扱う。Premium 通話は AWS 中継経由の Qwen Realtime を PoC 対象とし、検証合格まで本番採用しない。

- ドキュメント種別：技術スタック・アーキテクチャ定義
- バージョン：1.3
- 対象：iOS / Android
- 開発方針：クロスプラットフォーム・サーバーレス
- 開発フェーズ：PoC → MVP → 商用リリース

## 1. プロジェクト概要

### 1.1 目的

AIを会話相手として、選んだ言語で自然な1対1のチャット・音声会話を楽しめるモバイルアプリケーションを開発する。

学習管理ではなく、友人とやり取りするようなSNS風のコミュニケーション体験を提供する。学習レベルの設定・判定、会話中の自動採点・添削、発音の採点、学習レポート・進捗管理は実装しない。会話後の任意のフィードバックでは文法を含む5軸を1〜5で示すが、個々の会話で観察できた言語表現の傾向であり、語学力の判定や長期的な進捗評価ではない（詳細は[会話フィードバック設計](./architecture/011_conversation-feedback-design.md)）。

### 1.2 基本方針

- iOS・AndroidをFlutterで同時開発する。
- AWSをクラウド基盤として採用する。
- バックエンドはサーバーレスを基本とする。
- Premium 音声会話は PoC で AWS 中継経由の Qwen Realtime を検証する。Free / Standard はチャット専用とする。
- チャットはLINEのような1対1、ビデオ通話風の画面はTeamsのような1対1を基本とする。
- 会話言語とUI表示言語は別々に扱う。日常／ビジネスは会話の文脈であり、教材・学習コースの進捗管理は行わない。
- 利用者アカウント・ログインは設けない。匿名端末 ID と短期 API token を使用し、購入検証・利用制限はサーバーで行う。
- AI人物映像は生成しない。
- 通話相手は汎用アバターと声の種類で表現し、個人名や詳細な人物プロフィールは設定しない。
- ユーザーのカメラは任意でON/OFFできる。
- ユーザーのカメラ映像は原則として端末内プレビューのみとする。
- AIの内部処理状態は通話UIに表示しない。
- ユーザーがAI相手であることを認識できる透明性は維持する。
- 個人情報や会話データは原則として必要最小限だけ保持する。
- 商用サービスに必要な認証、利用制限、課金、監視、セキュリティを実装する。

---

## 2. 技術スタック一覧

### 2.1 モバイルアプリ

| 分類 | 技術 | 用途 |
|---|---|---|
| Framework | Flutter | iOS・Android共通開発 |
| Language | Dart | アプリケーション実装 |
| State Management / DI | flutter_bloc（Bloc / Cubit）+ get_it | 状態管理・依存性注入 |
| Architecture | Feature-first + クリーンアーキテクチャ（presentation / application / domain / data） | 機能単位の責務分離 |
| Data Access | Repository Pattern | データ取得処理の抽象化 |
| Navigation | go_router | 画面遷移 |
| HTTP Client | Dio | REST API通信 |
| Serialization | json_serializable / Freezed | JSON・不変モデル |
| Secure Storage | flutter_secure_storage | 短期 API token とローカル DB 鍵の保護 |
| Anonymous API identity | OS 提供機能による匿名端末 ID + 短期 API token | 利用者アカウントを作らずに API 利用量・購入権を識別 |
| App Attestation | App Attest（iOS）/ Play Integrity API（Android） | 採用済み。匿名トークン発行時にアプリの真正性を確認する。利用者アカウント認証の代替とはしない |
| Camera | camera | ユーザーカメラプレビュー |
| Speech Recognition / Synthesis | Qwen Realtime（Premium 通話の PoC 候補） | AWS 中継経由。安全性・法務・原価検証前は本番未採用 |
| Localization | intl | 多言語UI |
| Monitoring | Xcode Organizer / Play Console Android vitals | クラッシュ・ANR の把握。広告・分析・第三者のクラッシュ収集 SDK（Sentry 等）は初版では導入しない |
| In-App Purchase | in_app_purchase | ストア内課金 |

上表は採用方針であり、すべての実装完了を示さない。通常起動のスプラッシュからホームまでは Bloc / Cubit と get_it を使用し、初回設定をセキュアストレージへ保存する。法務文書は開発用の暫定版で、利用権のサーバー連携とホーム以降の機能は未実装。アプリ真正性確認、カメラ、監視、課金などの SDK は、機能実装時に権限・プライバシーへの影響を確認して導入する。

### 2.2 バックエンド

| 分類 | 技術 | 用途 |
|---|---|---|
| Runtime | Node.js | サーバーレスAPI実行 |
| Language | TypeScript | バックエンド実装 |
| Compute | AWS Lambda | API・業務処理 |
| API Gateway | Amazon API Gateway HTTP API | API公開 |
| API Authentication | 匿名端末 ID + 短期 API token | サーバーが token と購入検証結果から利用権限を判定 |
| App Attestation | App Attest / Play Integrity API（採用済み） | 匿名トークン発行時のアプリ真正性確認。不正利用対策の補助 |
| Database | Amazon DynamoDB | 購入紐付け・契約状態・利用権・利用量の最小限の記録 |
| Object Storage | Amazon S3 | 静的素材 |
| CDN | Amazon CloudFront | 静的素材配信 |
| Secrets | AWS Secrets Manager | 外部APIキー管理 |
| Scheduling | Amazon EventBridge | 定期処理・整合性補正 |
| Monitoring | Amazon CloudWatch | ログ・メトリクス・アラーム |
| Cost Guard | DynamoDB（原価台帳・機能停止スイッチ）、Amazon SNS（SMS）、Amazon SES | 原価・濫用・障害の自動停止と通知（[018](./architecture/018_cost-guard-design.md)） |
| Contact | API Gateway・Lambda・DynamoDB（TTL 30日、KMS）、AWS WAF（レート制限・CAPTCHA）、Amazon SES | 問い合わせ受付（[019](./architecture/019_contact-api-design.md)） |
| Admin | Amazon Cognito User Pool（管理者専用、自己登録なし、TOTP MFA） | 管理画面の認証 |
| Region | 東京（ap-northeast-1）のみ | バックアップも同リージョン（DynamoDB PITR）。別リージョンへの複製なし |
| Infrastructure as Code | AWS CDK | AWS環境構築 |

### 2.3 AI・音声会話

| 分類 | 技術 | 用途 |
|---|---|---|
| Conversational AI | OpenAI テキスト API（バックエンド経由） | Free は低コスト、Standard / Premium は高性能モデル。具体 ID は未確定 |
| Transport | 自社バックエンドへの HTTPS | チャットはテキスト。Premium 通話は別の AWS 音声中継 PoC 経路 |
| Speech Recognition / Synthesis | Qwen Realtime（PoC 候補） | Premium 通話で評価。音声は外部送信前に説明・同意し、責任者が法令・契約・公式資料を確認して判断を記録する。不明点が残る場合は送信を保留し、必要に応じて専門家へ相談 |
| Avatar | 静的プロフィール画像 | 通話相手の表示 |

Premium 通話に限り Qwen Realtime の AWS 中継を PoC で評価する。4言語・2声の音声品質、安全性、処理条件、遅延と原価を確認し、条件に合格するまで本番採用しない。

テキスト会話には LLM を利用する。チャットの会話フィードバックは利用者の明示操作後に生成し、通話用の対応は別途設計する。チャット・通話テキストは本人の DynamoDB 履歴に保存する方針だが、通話保存は未実装。音声は保存しない。固定の月間通話分数枠を設けず、原価・異常利用保護は別途確定する。

### 2.4 開発・運用

| 分類 | 技術 |
|---|---|
| IDE | Visual Studio Code |
| Android SDK / Emulator | Android Studio |
| iOS Build | Xcode / macOS |
| AI Coding Assistant | GitHub Copilot |
| Version Control | Git |
| Repository | GitHub Monorepo |
| CI/CD | GitHub Actions |
| Infrastructure Management | AWS CDK |
| Flutter Test | flutter_test / integration_test |
| Backend Test | Vitest |
| Static Analysis | flutter analyze / ESLint |
| Security Scanning | CodeQL / Dependabot / Secret Scanning |

---

## 3. システムアーキテクチャ

### 3.1 全体構成

```text
┌──────────────────────────────────┐
│ Flutter Mobile App               │
│ UI・マイク・端末内 STT / TTS      │
└────────────────┬─────────────────┘
                 │ HTTPS（テキスト API）
                 ▼
┌──────────────────────────────────┐
│ 自社バックエンド                  │
│ 認証・認可・利用枠・安全性検査    │
│ API Gateway / Lambda / DynamoDB  │
└──────────────┬───────────────────┘
               │ HTTPS（TLS 1.2 以上）
               ▼
┌──────────────────────────────────┐
│ 外部 AI（テキスト）               │
└──────────────────────────────────┘
```

匿名端末 ID に対して発行した短期 API token とストア購入検証結果を用い、認可・利用枠をサーバーで検証する。端末 ID・token の具体的な方式は OS 別 PoC 後に確定する。通話認可の詳細は[システム構成設計](./architecture/015_system-architecture.md)に従う。

### 3.2 責務分離

**Flutter**

- UI描画
- 通話操作
- マイク・カメラ制御
- 端末内の音声認識・合成
- 字幕表示
- API呼び出し
- ローカル状態管理
- 会話設定の管理

**AWS Backend**

- ユーザー認証・認可
- AI会話セッションの発行
- 利用時間・課金権限管理
- 購入の紐付け・復元と最小限の利用量管理
- 外部APIキー保護
- 外部 AI へのテキスト送信と入出力の安全性検査
- 利用量制限・不正利用防止
- エラー・障害管理

**外部 AI（候補）**

- 外国語会話

---

## 4. 通話UI/UX設計ルール

### 4.1 基本コンセプト

チャットは友人とのメッセージ交換、通話は友人との通話体験を基本とする。会話中に採点や学習タスクを挟まず、通話終了後は希望者に会話フィードバックを表示してから通話元へ戻る。

### 4.2 表示する情報

- 通話相手の声の種類と学習対象言語
- 通話相手の汎用アバター
- 通話時間
- マイクON/OFF
- カメラON/OFF
- スピーカー操作
- 通話終了ボタン
- 任意表示の字幕
- 自分のカメラプレビュー

### 4.3 原則として表示しない情報

- AIが考えています
- AIが話しています
- AIが返答を生成しています
- LLM処理中
- 音声解析中
- 推論中
- AI内部ステータス
- AIの音声波形を強調した演出

### 4.4 画面内部状態

```dart
enum CallStatus {
  idle,
  connecting,
  connected,
  reconnecting,
  ending,
  ended,
  failed,
}
```

内部状態はBloc / Cubitで管理するが、通話中に技術的なAI処理状態を表示しない。

実際の通信障害や接続切断については、一般的な通話アプリと同様に適切な通知を表示する。

### 4.5 カメラ仕様

- カメラの利用は任意。
- 初期状態はOFF。
- ユーザーが明示的に許可した場合のみ起動する。
- カメラ映像は原則としてローカルプレビューに限定する。
- カメラOFF時は映像取得を停止する。
- カメラ映像の録画・外部送信は初期仕様に含めない。

### 4.6 最小限の画面構成

| 画面 | 役割 |
|---|---|
| 初回設定 | 会話言語を選択。UI 表示言語は OS 設定に従い、アプリ内の変更設定は設けない。表示ロケール・フォールバックは[共通部品仕様](./feature/999_common/999_sceeen-spec-common.md)に従う。レベル設定・登録画面は設けない |
| ホーム | 新規チャットとランダム通話への入口 |
| チャット一覧 | 端末内の会話・振り返りと新規チャットへの入口 |
| 1対1チャット | 吹き出し、入力欄、同じ相手との通話、任意の振り返り・会話削除。既存会話の言語・モード・声は変更しない |
| 1対1通話 | 静的な相手画像、通話時間、マイク・カメラ・スピーカー・終了操作。任意字幕・自分のプレビュー |
| AI相手・声の選択 | 初期は学習対象言語 × 声の種類（男性的 / 女性的）の8候補。日常 / ビジネスは会話モードで切替え、人物設定は作り込まない |
| 設定 | 会話言語、音声・字幕、履歴削除、データ削除、ヘルプ・法的情報への入口 |
| プラン／契約管理 | 無料・通常・ビジネス上位の比較、購入、復元、更新日・ストア契約管理への導線 |

ランダム通話は候補選定後に開始し、開始確認画面を挟まない。利用上限の案内や履歴・プロフィール初期化の確認は必要に応じてダイアログで表示する。AI 応答の報告はお問い合わせ画面から行い、個別の相手プロフィール画面は設けない。マイク・カメラの権限要求は用途説明後に OS 標準ダイアログを使う。

送信失敗・再試行、接続中・再接続・切断、購入確認中・反映待ちは該当画面内に表示する。ホーム、チャット一覧、通話相手一覧、設定にはチャット・通話・設定のボトムナビを表示する。タイムライン、投稿、フォロー、グループ会話、独立した通話履歴・学習画面は設けない。社内管理画面は別システムとして作成し、本アプリの画面一覧に含めない。

---

## 5. バックエンドAPI

商用 API の論理機能は次のとおりとする。具体的な URL・header・token 発行手順は[チャット API 契約](./architecture/006_chat-data-api-contract.md)と[システム構成設計](./architecture/015_system-architecture.md)に従い、OS 別 PoC 後に確定する。

| 機能 | 方針 |
|---|---|
| 匿名 API セッション | OS 提供機能による匿名端末 ID をもとに短期 API token を発行する。ID の再インストール後維持は保証しない |
| チャット応答 | token・利用権・要求を検証し、要求中のみ文脈を処理する。会話本文・応答を永続保存しない |
| 利用権・購入検証 | Apple / Google の購入をサーバーで検証し、匿名端末 ID に対する利用権を管理する |
| カタログ・フィードバック・問い合わせ | 必要なデータだけを処理し、問い合わせ以外の会話・学習履歴をサーバー保存しない |

利用者登録・ログイン・アカウント削除・会話履歴同期・学習記録の取得／削除 API は設けない。アプリ真正性確認は App Attest / Play Integrity API を採用し、利用者認証の代替とはしない。会話本文・学習記録は端末内だけで扱う。購入記録は最終の失効または返金から1年で削除し、会計にはストアの月次レポートだけを7年保管する（詳細は[ストア掲載・開示ワークシート](./plans/store-listing-disclosures.md)の「法務・表示」）。

---

## 6. セキュリティ

### 6.1 参照規格

- OWASP MASVS
- OWASP ASVS
- OWASP API Security Top 10
- OWASP Top 10 for LLM Applications
- NIST SP 800-218（SSDF）
- ISO/IEC 27001・27002
- ISO/IEC 27701（プライバシー管理）
- 日本の個人情報保護法・関連ガイドライン

### 6.2 基本セキュリティルール

1. APIキーをFlutterアプリ内に埋め込まない。
2. 外部 AI は必ずバックエンドから呼び出す。アプリは用途限定の短命な自社セッションを使い、プロバイダーへ直結しない。
3. すべての通信をTLSで保護する。
4. ユーザー別のデータアクセス権限をサーバー側で検証する。
5. 会話音声・カメラ映像は原則として永続保存しない。
6. 認証トークンはOSのセキュアストレージに保存する。
7. ログに秘密情報・音声・会話内容を原則出力しない。
8. 利用時間・APIリクエスト・同時接続数に上限を設定する。
9. AI応答を信頼済みの命令として実行しない。
10. GitHub Actionsで静的解析と脆弱性検査を実施する。
11. 開発・ステージング・本番環境を分離する。
12. ユーザーデータの保存期間・削除条件を明確にする。

### 6.3 プライバシー方針

| データ | 方針 |
|---|---|
| ユーザー音声 | 原則保存しない |
| ユーザーカメラ映像 | 原則端末内処理 |
| AI音声 | 原則保存しない |
| 会話全文・トーク履歴 | 自社サーバーでは永続保存しない。端末内のみ暗号化保存し、個別・全削除と保持期間を設ける |
| 学習レベル・総合評価・長期進捗 | 収集・生成・保存しない |
| 会話フィードバック | 5軸の傾向と短い振り返りのみ生成し、会話に付属するデータとして端末内の暗号化 DB に保存。会話と同じく最終更新から90日で削除し、バックアップ対象外。会話本文・音声は結果に含めない |
| 会話言語・相手等の設定 | 原則端末内保存。会話処理に必要な設定のみ送信 |
| 表示名・プロフィール画像 | ニックネーム可、画像は任意。端末内で暗号化し、AI・自社サーバーに送らない |
| 生年月日・職業 | 生年月日は収集しない。職業は任意で端末内に保存し、職業別シナリオ チャット（Standard / Premium）の利用時だけ職業コードを送信する（v0.5、[017](./architecture/017_occupation-learning-design.md)）。未成年を提供対象に加える変更を行う場合は、責任者が法令・公的資料を確認して年齢確認・同意方式を別途設計し、不確実性が解消できない場合は対象拡大を保留する |
| 学習記録（職業別学習） | 場面 ID・語彙 ID・ヒント回数・最終利用日時のみ保存し、本文を含めない。最終利用から1年で自動削除し、アプリ内で個別・全削除できる（v0.5） |
| 氏名・メール・電話番号 | 利用者登録のために収集しない。問い合わせの返信先は別目的として設計する |
| 決済情報 | ストア課金基盤で処理 |
| API 識別情報 | 匿名端末 ID と短期 API token。token とローカル DB 鍵はセキュアストレージで保護し、端末フィンガープリントは使わない |
| 購入・利用量 | サーバー検証、復元、不正防止に必要な識別子・状態・有効期限・利用量のみ管理 |

自社で永続保存しない場合も、クラウドAIでの会話処理には本文・音声の送信が必要になる。外部AIサービスの学習利用有無、ログ保持・削除条件、処理地域、ゼロデータ保持の適用可否は対象APIごとに確認し、プライバシーポリシーに反映する。

会話履歴 DB はクラウドバックアップ・端末間転送の対象外とする。プロフィール・設定・学習記録 DB は同一 OS のバックアップ対象とし、OS 間の権利共有は提供しない。再インストール後に匿名端末 ID が維持されない場合や購入復元では履歴が復元されないことを説明する。匿名端末 ID・短期 API token と、採用する場合のアプリ真正性情報の取扱いをプライバシー表示に含める。ログ・分析・クラッシュ監視には本文、音声、購入トークン、個人情報を含めず、広告・追跡SDKは導入しない。

---

## 7. 推奨リポジトリ構成

```text
lang-app/
├── apps/
│   └── mobile/
│       ├── lib/
│       │   ├── app/
│       │   │   ├── router/
│       │   │   └── theme/
│       │   ├── core/
│       │   │   ├── network/
│       │   │   ├── security/
│       │   │   ├── media/
│       │   │   └── errors/
│       │   ├── features/
│       │   │   ├── splash/
│       │   │   ├── tutorial/
│       │   │   ├── terms/
│       │   │   ├── initial_settings/
│       │   │   ├── home/
│       │   │   ├── chat_list/
│       │   │   ├── chat/
│       │   │   │   ├── presentation/
│       │   │   │   ├── application/
│       │   │   │   ├── domain/
│       │   │   │   └── data/
│       │   │   ├── call_list/
│       │   │   ├── calling/
│       │   │   ├── setting/        # SCR-090〜095
│       │   │   └── error/          # SCR-ERR
│       │   └── main.dart
│       ├── test/
│       ├── integration_test/
│       ├── android/
│       └── ios/
│
├── services/
│   └── api/
│       ├── src/
│       │   ├── handlers/
│       │   ├── application/
│       │   ├── domain/
│       │   ├── repositories/
│       │   ├── integrations/
│       │   │   └── openai/
│       │   └── security/
│       └── tests/
│
├── infrastructure/
│   └── cdk/
│
├── packages/
│   ├── api-contract/
│   └── shared-schema/
│
├── docs/
│   ├── architecture/
│   ├── business-rules/
│   ├── security/
│   ├── api/
│   └── decisions/
│
├── .github/
│   ├── workflows/
│   └── instructions/
│
└── README.md
```

---

## 8. 開発フェーズ

### Phase 1：PoC

- Flutterプロジェクト作成
- flutter_bloc / get_it導入
- 通話風UI実装
- 自社バックエンド経由の候補音声 API 接続
- マイク入力・音声応答
- 相手プロフィール画像表示
- iOS・Android実機検証

**完了条件：両OSでAIと自然に音声会話ができること。**

### Phase 2：MVP

- 匿名端末 ID と短期 API token を実装し、API Gateway とバックエンドで認証・利用権検証を構成。アプリ真正性確認は OS 別 PoC 後に採否を決定
- AWS Lambda・API Gateway
- DynamoDB
- 1対1チャット・トーク一覧
- 複数言語対応
- 利用時間制限
- カメラプレビュー
- 端末内の暗号化トーク履歴・削除操作


**完了条件：登録やレベル設定なしで、会話言語の選択からチャット・通話まで利用できること。**

### Phase 3：商用リリース

- アプリ内課金
- ストア課金権利のサーバー検証
- 不正利用対策
- API利用量監視
- 費用上限・アラート
- プライバシーポリシー・利用規約
- セキュリティ検査
- TestFlight / Google Playテスト
- 本番リリース

**完了条件：課金・運用・セキュリティを含めた商用サービスとして運用可能であること。**

---

## 9. ランニングコスト方針

### 9.1 主な課金対象

| サービス | 課金対象 |
|---|---|
| OpenAI Responses API | テキスト生成などの利用量 |
| AWS Lambda | リクエスト数・実行時間 |
| API Gateway | APIリクエスト |
| DynamoDB | 読み書き・ストレージ |
| API 識別・真正性確認 | 匿名端末 ID・短期 token の運用費と App Attest / Play Integrity API の利用条件を確認。管理者専用 Cognito の費用は別途 |
| 原価予算 | 月の上限と自動停止は[ストア掲載・開示ワークシート](./plans/store-listing-disclosures.md)の「原価予算の算出」と [018](./architecture/018_cost-guard-design.md) に従う |
| Secrets Manager | シークレット・API呼び出し |
| CloudWatch | ログ・メトリクス・アラーム |
| S3 / CloudFront | 保存・配信量 |
| Apple / Google | 開発者登録・ストア手数料等 |

### 9.2 コスト最適化

- AI人物映像生成サービスは利用しない。
- AWS Lambdaは必要なときだけ実行する。
- 安全性・利用権の強制のため音声は自社バックエンドで中継し、その通信・実行費用を実測する。
- 会話時間に上限を設定する。
- ユーザー単位の月間利用量を管理する。
- 会話フィードバックの生成費用は、利用回数・入力上限を設計して原価試算に含める。
- CloudWatchのログ保持期間を制限する。
- 不要な会話データを保存しない。
- AWS Budgetsと利用量アラートを設定する。

---

## 10. 設計上の重要事項

### 10.1 AIと実際の人物を区別する

ユーザーには人と会話するような自然な体験を提供する。

ただし、AI である事実は利用開始時やチャット・通話相手の表示で明示する。

### 10.2 AIの内部状態とUIを分離する

内部的には接続・発話・応答生成などの状態を持つが、通話画面では一般的な通話UIとして表示する。

### 10.3 音声処理と状態管理を分離する

音声データ本体は自社バックエンドを経由する通信層で処理する。双方向方式は PoC で検証する。

Bloc / Cubitは通話状態、権限、字幕、エラーなどUIに必要な情報を管理する。

### 10.4 将来のAIモデル変更に対応する

AI接続処理は抽象化したサービス層に実装し、特定のAIモデルへの直接依存をUIや業務ロジックに持ち込まない。

### 10.5 商用化に向けた制御

利用時間・利用料金・不正利用防止はサーバー側で管理する。

クライアントからの利用時間申告のみを信頼せず、セッション状態と実際の利用記録を照合する。

---

## 11. 最終採用方針

**Frontend**
- Flutter
- Dart
- flutter_bloc
- get_it
- Feature-first + クリーンアーキテクチャ（4層）
- go_router
- Dio

**Backend**
- TypeScript
- Node.js
- AWS Lambda
- API Gateway
- 匿名端末 ID・短期 API token の安全な保存と再発行、再インストール後の購入再紐付けを OS 別に検証
- DynamoDB

**AI**
- 音声モデル・自社中継方式は PoC 後に選定
- テキスト会話用のストリーミングLLM API（モデル未選定）

**Media**
- 静的プロフィール画像
- ユーザーのローカルカメラプレビュー
- AI人物映像生成なし

**Infrastructure**
- AWS CDK
- CloudWatch
- Secrets Manager
- GitHub Actions

**Security**
- OWASP MASVS
- OWASP ASVS
- OWASP LLM Top 10
- NIST SSDF
- ISO/IEC 27001・27002

この技術構成を商用アプリ開発の基本方針とする。

ただし、依存ライブラリのバージョン、AI・音声モデル、テキスト API の認証・課金仕様、商用契約条件は実装開始時およびリリース前に再確認する。