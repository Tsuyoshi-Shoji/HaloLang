# 職業別学習 設計

| 項目 | 内容 |
|---|---|
| 作成日 | 2026-12-11 |
| 版 | v1.2 |
| 根拠 | [ストア掲載・開示ワークシート](../plans/store-listing-disclosures.md)、[職業別学習 機能案 v0.2](../plans/HaloLang_occupation_learning_proposal.md) §9 |
| 関連設計 | [012 AI 会話設計](./012_ai-conversation-design.md)、[015 システム構成](./015_system-architecture.md)、[011 会話フィードバック設計](./011_conversation-feedback-design.md)、[110 職業別学習 画面仕様](../feature/110_occupation-learning/110_screen-spec-occupation-learning.md) |
| 実装範囲 | 初版は段階1（職業別シナリオ チャット）・段階2（職業語彙・学習記録）に加え、Premiumの職業別シナリオ通話を提供する。段階3（表現力トレーニング）は初版対象外。本書はチャット・学習記録の契約を定め、通話セッション契約は別途設計する |

## 1. 目的と範囲

利用者が選んだ職業に合わせて会話の場面・相手役・語彙をサーバーで用意し、学習記録は端末内だけに蓄積する。利用者アカウントを設けず、場面付き会話の処理に必要な情報だけを API へ送り、会話本文・学習記録を HaloLang サーバーへ永続保存しない。

| 区分 | 内容 | 提供 |
|---|---|---|
| 職業選択 | フェーズ1・2の17職業から1つ、または「選択しない」 | 全プラン |
| 職業別シナリオ（チャット） | `business` モード内で場面を選んで会話する | Standard / Premium |
| 職業語彙 | 場面ごとの語彙を会話に自然に入れる。学習記録画面で使用状況を確認する | Standard / Premium（記録の閲覧・削除は全プラン） |
| 学習記録 | 練習した場面・提示語彙・使用語彙・フィードバックのヒント回数を端末内に保存 | Standard / Premium で蓄積、全プランで閲覧・削除 |
| 職業別シナリオ通話 | `business` モード内で場面を選んで通話する。通話セッション契約は別設計 | Premium（初版対象） |
| 表現力トレーニング | 言い換え提案・トーン切替練習 | 初版対象外 |

`daily` モードは職業別シナリオと統合せず、従来の会話として提供する。

## 2. 設定ファイル

職業・場面・語彙は `services/api/config/ai/occupation-config.yml` で管理し、`persona-config.yml` と同様にバックエンドのデプロイ物へ同梱する（`services/api/scripts/copy-persona-config.mjs`）。モバイルアプリにはプロンプト本文を含めない。

```yaml
schemaVersion: 1
configVersion: occupation-1
common:
  instructions: |   # 全場面共通の指示（相手役は架空、専門的助言をしない、機密を求めない 等）
occupations:
  sales:
    phase: 1
    label: 営業                 # プロンプト用の日本語名
    allowedModes: [business]
    restrictedTopics: …         # 扱わない話題（日本語）
    scenes:                     # 5〜10件。初期は各5件
      - sceneId: product_demo
        counterpartRole: …      # 相手役（プロンプト用、日本語）
        situation: …
        goal: …
        expressionFocus: …
        display:                # 画面表示用。プロンプト本文は含めない
          ja: { title: …, counterpart: …, goal: … }
          en: { … }
          zh-Hans: { … }
          ko: { … }
        vocabulary:             # 3〜8件。初期は各4件
          - { id: sales.quotation, ja: 見積もり, en: quotation, zh-Hans: 报价, ko: 견적 }
```

### 2.1 検査

起動時に `validateOccupationConfig` が次を検査し、違反時は起動を失敗させる。別の職業・場面への暗黙の置き換えは行わない。

- ルート・職業・場面・表示・語彙のキー集合が完全一致すること（未知キー・欠落を拒否）。YAML の重複キーも拒否する。
- 職業キーが17職業の固定リストと一致し、`phase` が §4.2 の区分と一致すること。`allowedModes` は `[business]` のみ。
- `sceneId` は `^[a-z][a-z0-9_]{2,47}$` で職業内一意。語彙 ID は `<職業コード>.<snake_case>` で全体一意。
- 表示文言・語彙は4言語すべて必須。文字数上限（タイトル・相手役30、目標60、英語は1.5倍、語彙30、プロンプト用項目120、禁止話題300、共通指示2,000）と制御文字を検査する。

### 2.2 機能案からの変更点

- 語彙セット（`vocabularySetId`）による間接参照をやめ、語彙を場面に直接記述する。参照切れを構造的に防ぐため。
- 語彙の「意味」「例文」は初期コンテンツに含めない。4言語の用語対訳だけを持つ。
- コンテンツのネイティブ確認・業界経験者レビュー・公開前検証は行わない（機能案 §9-4）。機械的な検査のみ行う。

## 3. API

場面カタログと場面付きチャットは匿名 API セッションを用いる。Cognito 等の利用者アカウントは要求しない。学習記録の取得・削除 API は設けず、記録はローカル DB のみで扱う。ローカル開発モードでは場面付き会話を受け付けない。利用権を確認できない場合は `403 NOT_AVAILABLE`。

### 3.1 場面カタログ

`GET /v1/occupations/{occupation}/scenes`（全プラン）

```json
{
  "occupation": "sales",
  "configVersion": "occupation-1",
  "scenes": [
    {
      "sceneId": "product_demo",
      "display": { "ja": { "title": "…", "counterpart": "…", "goal": "…" }, "en": {}, "zh-Hans": {}, "ko": {} },
      "vocabulary": [{ "id": "sales.quotation", "terms": { "ja": "…", "en": "…", "zh-Hans": "…", "ko": "…" } }]
    }
  ]
}
```

- `none`・旧職業値・未知の職業は `404 NOT_FOUND`。
- 相手役・状況・重点表現・禁止話題などプロンプト用項目は返さない。

### 3.2 場面付きチャット

`POST /v1/chat/responses` の要求に任意項目 `scenario` を追加する。

```json
{ "…": "既存項目", "conversationMode": "business", "scenario": { "occupation": "sales", "sceneId": "product_demo" } }
```

| 条件 | 応答 |
|---|---|
| `scenario` のキーが `occupation`・`sceneId` 以外、値が `^[a-z][a-z0-9_]{1,47}$` 以外 | `400 VALIDATION_ERROR` |
| `conversationMode` が `business` 以外 | `400 VALIDATION_ERROR` |
| 設定にない職業・場面 | `400 VALIDATION_ERROR` |
| ローカルモード・通話ターン | `403 NOT_AVAILABLE` |
| Free プラン | `403 NOT_AVAILABLE`（費用予約・生成の前に拒否） |
| 設定ファイル未読込 | `503 SERVICE_UNAVAILABLE` |
| ローカル保存済み会話と `scenario` の有無・値が異なる | クライアント側で拒否し API を呼び出さない |

- 会話の場面は最初の送信前にローカルで確定し、同じ会話の途中で変更できない。API は各要求の `scenario` が許可済み設定に存在することを検証する。
- 冪等性の指紋は `scenario` を含む要求全体から計算する。
- `scenario` は端末内の会話設定に保存する。サーバーに会話保存項目や履歴一覧・詳細 API は設けない。

### 3.3 学習記録（ローカル）

記録はローカル DB から読み書きし、API に取得・削除要求を送らない。画面は `lastUsedAt` 降順で表示し、現在の職業設定にない場面・語彙 ID は表示しない。個別・全件削除は端末内 DB のトランザクションで行う。プラン解約後も閲覧・削除はできるが、新規の蓄積は行わない。

## 4. プロンプト構成

`resolveConversation` は次の順で連結する。職業ブロックは設定ファイル由来の値だけで組み立て、利用者の入力を連結しない。

1. 共通指示 → 2. 学習言語の指示 → 3. 会話モード（`business`）の指示 → **4. 職業ブロック** → 5. チャット用指示

職業ブロックの内容：

- 職業別の共通指示（`common.instructions`）
- 利用者の職業（`label`）、場面（`situation`）、AI の相手役（`counterpartRole`）、会話の目的（`goal`）、重点表現（`expressionFocus`）
- この場面で自然に使う語彙（学習言語の用語のみ）
- 復習語彙：同じ学習言語・職業の学習記録で「提示済みかつ未使用」の語彙から、現在の場面以外を設定順に最大3件
- 扱わない話題（`restrictedTopics`）

学習記録の取得に失敗した場合は復習語彙なしで会話を続ける。

## 5. 学習記録

### 5.1 ローカル DB 項目

プロフィール・設定データと同じバックアップ対象領域のローカル DB に保存する。会話 DB とは分離し、同一 OS バックアップの対象にする。

| 属性 | 型 | 内容 |
|---|---|---|
| `learningLanguage` | TEXT | 学習対象言語 |
| `occupation` | TEXT | 職業コード |
| `practicedSceneIds` | JSON / relation | 練習した場面 ID |
| `presentedVocabularyIds` | JSON / relation | 会話で提示した語彙 ID |
| `usedVocabularyIds` | JSON / relation | 利用者の発言で使用を検出した語彙 ID |
| `hintCounts` | JSON | 会話後フィードバックのヒント出現回数（`varyVocabulary` 等、011 の5種） |
| `lastUsedAt` | INTEGER | 最終更新時刻（UTC epoch） |

会話本文、利用者の発言、AI の応答、固有名詞、学習レベル・能力の推定値は学習記録に含めない。学習記録は最終利用から1年でローカル DB から自動消去する。

### 5.2 更新

- **場面付きチャットの応答完了後**：クライアントは `practicedSceneIds` に場面、`presentedVocabularyIds` に当該場面の全語彙、`usedVocabularyIds` に検出語彙をローカル DB へ記録する。
- **使用語彙の検出**：利用者の今回の発言を NFKC 正規化・小文字化し、同じ職業の全語彙と照合する。英語は前後が文字・数字でない位置での一致、日本語・中国語・韓国語は部分一致とする。AI による抽出は行わない。
- **会話後フィードバック生成時**（011）：場面付き会話であれば、返したヒントごとに `hint_<hintId>` を1加算する。
- **会話後フィードバック生成時**（011）：場面付き会話であれば、返したヒントごとにローカル `hintCounts` を1加算する。
- ローカル記録の更新失敗は会話応答・フィードバックを失敗させない。ログは失敗種別だけを出し、本文・ID を出さない。

### 5.3 削除

- 利用者による個別・全削除（§3.3）。
- 最終利用から1年でローカル DB から自動消去する。バックアップ復元後も期限切れ記録を表示しない。
- 利用者アカウント・アカウント削除 API は設けない。匿名サーバー記録への請求は[データ取扱い一覧](../security/data-handling-inventory.md)の問い合わせ手順で行う。
- 会話履歴の削除では学習記録を削除しない（別操作）。画面で区別して案内する。

## 6. モバイル

- 職業は初期設定（任意・スキップ可）と設定詳細で選択し、端末のプロフィールに保存する。サーバーへは場面付きチャットの要求時に職業コードだけを送る。
- 新規チャットで「有料プラン・`business`・職業選択済み・商用 API 利用可」の場合だけ匿名 API セッションで場面カタログを取得し、場面選択を表示する。取得に失敗した場合は場面選択を出さず、通常のビジネス会話を続けられる。
- 初版ではPremiumの職業別シナリオ通話も提供する。通話開始時は`business`、選択職業、選択場面をサーバーで検証し、職業コードと場面IDだけを渡す。通話セッションへの場面設定・権利検証の詳細は、Qwen中継の設計と併せて別途定義し、公開前に本書と通話画面仕様へ反映する。
- 場面付き会話の初回送信前に、業務上の機密情報・顧客情報を入力しない旨の案内を1回だけ表示する（チャットの初回同意とは別の記録）。
- 学習記録画面（SCR-110）でローカル DB の職業ごとの練習場面・語彙の使用状況・ヒント回数を表示し、個別・全削除できる。最終利用から1年で自動消去し、OS バックアップの復元後も期限を適用する。

画面の詳細は [110 画面仕様](../feature/110_occupation-learning/110_screen-spec-occupation-learning.md) を参照。

## 7. 未対応・別途設計する事項

| 項目 | 方針 |
|---|---|
| 職業別通話（Premium） | 初版対象。Qwen PoC と並行して、通話セッション設定への職業ブロック、場面選択、認可・利用量の契約を別途設計・検証する。完了までは通話を公開しない |
| 言い換え提案・トーン切替練習 | 初版対象外。将来着手する場合は別途設計する |
| 語彙の意味・例文 | コンテンツ追加時にスキーマを拡張する（`schemaVersion` を上げる） |
| フェーズ3の職業 | 設計対象外 |
