# アーキテクチャ方針（モバイルアプリ）

## 改訂履歴

| 版 | 内容 |
|----|------|
| 1.0 | 初版（暫定）。状態管理・DI・レイヤー・feature 分割・起動制御の方針を定義 |
| 1.1 | 共通モデルとプロフィール・利用権の操作の所有範囲を明確化 |

## 目次

1. 方針の概要
2. 決定事項と理由
3. レイヤー構成
4. feature 分割
5. core の内容
6. DI（get_it）
7. エラー処理
8. 起動制御の方針
9. 未確定事項

## 1. 方針の概要

- 対象は `apps/mobile/`（Flutter）。リポジトリ全体の構成は [tech-stack.md](../tech-stack.md) §7 に従う。
- Feature-first + クリーンアーキテクチャ（4層）。状態管理は `flutter_bloc`、DI は `get_it`。

## 2. 決定事項と理由

| # | 決定 | 理由 |
|---|------|------|
| D-01 | 状態管理は flutter_bloc、DI は get_it | `.github` の規約に合わせ、tech-stack.md の Riverpod / MVVM 記載を修正した |
| D-02 | レイヤーは presentation / application / domain / data の4層 | ユースケース（プラン判定・開始条件など）を UI から切り離しテストしやすくするため |
| D-03 | feature は仕様書の番号単位で分割 | 仕様書とコードを 1:1 で対応させ、保守しやすくするため |
| D-04 | feature 間の直接 import を許可。再利用画面は共通部品にしない | 設定から開くチュートリアル・規約は元画面の View を直接再利用する。過剰な抽象化を避ける |
| D-05 | 起動時の遷移先は Bloc が判定し、go_router の redirect はガードに限定 | 判定ロジックをテスト可能にし、ルーターを単純に保つため |

## 3. レイヤー構成

```
presentation → application → domain ← data
```

| 層 | 内容 | 依存してよいもの |
|----|------|------------------|
| presentation | Page / Widget / Bloc / Cubit / State / Event | application, domain, core |
| application | UseCase（1操作1クラス）。複数 repository の組み合わせ | domain, core |
| domain | Entity, Value Object, enum, Repository インターフェース, Failure | 純粋な Dart のみ |
| data | DataSource, DTO, Mapper, Repository 実装 | domain, core, 外部パッケージ |

ルール:

- presentation から data を直接 import しない。
- domain は Flutter / 外部パッケージ（freezed 等の生成用を除く）に依存しない。
- DTO と Entity は分け、変換は data の Mapper で行う。
- Bloc は UseCase を受け取る。参照のみの処理でも UseCase を必須とし、Bloc から repository を直接呼ばない。
- 課金状態・利用上限・権限の判定はサーバー側。クライアントの判定は表示上のヒントに限る（[security-principles.md](../security/security-principles.md)）。

## 4. feature 分割

仕様書（`docs/feature/`）の番号単位で feature を作る。

| 仕様 | feature | 画面ID |
|------|---------|--------|
| 000 | `splash` | SCR-000 |
| 010 | `tutorial` | SCR-010 |
| 020 | `terms` | SCR-020 |
| 030 | `initial_settings` | SCR-030 |
| 040 | `home` | SCR-040 |
| 050 | `chat_list` | SCR-050 |
| 060 | `chat` | SCR-060 |
| 070 | `call_list` | SCR-070 |
| 080 | `calling` | SCR-080 |
| 090 | `setting`（091〜095 を含む） | SCR-090〜095 |
| 990 | `error`（エラー案内の表示） | SCR-ERR |
| 999 | `core/widgets`（共通ヘッダー・ボトムナビ） | CMP-999 |

- 設定から開くチュートリアル・規約・プライバシーポリシーは `tutorial` / `terms` の View を直接 import して再利用する（同意フラグ保存・ボタンは表示しない）。
- 複数 feature が使うドメイン概念（`LearningLanguage`, `ConversationMode`, `SessionStyle`, プラン、利用権、プロフィール）は `core/models/` に置く。プロフィール・利用権の操作は `setting` が所有する。詳細は[共通モデル設計](./005_shared-models-design.md)に従う。

## 5. core の内容

| ディレクトリ | 内容 |
|--------------|------|
| `core/errors` | Failure 型、Result |
| `core/network` | dio クライアント、インターセプター（認証・リトライ・タイムアウト） |
| `core/security` | トークン保存（flutter_secure_storage） |
| `core/ai` | `AiChatClient` 等のクライアント側抽象。システムプロンプトの管理・組み立てはバックエンドに置く |
| `core/speech` | STT / TTS 抽象 |
| `core/media` | マイク・カメラ・権限 |
| `core/logging` | ロガー（本文・個人情報・トークンを出さない） |
| `core/widgets` | 共通ヘッダー・ボトムナビ（CMP-999） |
| `core/models` | 共通 enum・共通 Entity |

## 6. DI（get_it）

- 登録は `app/di/` に集約する。feature ごとに `register<Feature>()` 関数を持つ。
- repository・datasource・usecase は `registerLazySingleton`、Bloc は `registerFactory`。
- 画面で `BlocProvider` に `getIt<XxxBloc>()` を渡す。Bloc 以外を Widget から `getIt` で直接取得しない。
- アプリ全体で共有する Bloc（プラン・プロフィール等）は `app/` で `BlocProvider` を提供する。
- テストでは get_it を使わず、Bloc にモックを直接渡す。

## 7. エラー処理

- domain / application の失敗は `Result<T>` と sealed class `Failure` で表す。
- Failure の種別: ネットワーク / タイムアウト / 認証 / レート制限 / プラン制限 / 不適切な応答 / 不明。
- Bloc は Failure を State に載せ、UI は l10n 文言で表示する。
- 例外を握りつぶさない。ログには種別のみ出し、本文は出さない。

## 8. 起動制御の方針

- 起動時の遷移先判定は `StartupBloc`（splash feature）が行う。順序は [splash 仕様](../feature/000_splash/000_sceeen-spec-splash.md) に従う（チュートリアル → 規約同意 → 初期設定 → ホーム）。権限は各機能の使用直前に要求する。
- go_router の `redirect` は「未完了のステップを飛ばして先へ進めない」ガードに限定し、判定ロジックは持たない。
- 詳細は[画面遷移設計書](./002_screen-transition-design.md)で定義する。

## 9. 未確定事項

- プロフィールの入力制約・保存先や利用権 API の詳細などは[共通モデル設計の未確定事項](./005_shared-models-design.md#6-未確定事項)に従う。
