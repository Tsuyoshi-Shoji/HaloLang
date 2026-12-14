# ディレクトリ構成設計書（モバイルアプリ）

## 改訂履歴

| 版 | 内容 |
|---|---|
| 1.0 | 初版（暫定）。モバイルアプリの配置、命名、テスト構成を定義 |
| 1.1 | 共通モデルと feature の domain の境界を反映 |

## 目次

1. [対象と方針](#1-対象と方針)
2. [全体構成](#2-全体構成)
3. [画面仕様と feature の対応](#3-画面仕様と-feature-の対応)
4. [各 feature の構成](#4-各-feature-の構成)
5. [アプリ全体と共通処理](#5-アプリ全体と共通処理)
6. [命名と生成ファイル](#6-命名と生成ファイル)
7. [テストの配置](#7-テストの配置)
8. [現状と未確定事項](#8-現状と未確定事項)

関連資料: [アーキテクチャ方針](./001_architecture-policy.md)、[画面遷移設計](./002_screen-transition-design.md)、[Bloc 設計](./003_state-management-design.md)、[技術スタック](../tech-stack.md)

## 1. 対象と方針

- 対象はモノレポ内の Flutter アプリ `apps/mobile/`。以下のツリーは**目標構成**であり、未実装のディレクトリやファイルを含む。
- feature はベースの画面仕様書に合わせて分割する。設定から遷移する SCR-091〜095 は `setting` に含め、画面ごとに別の feature は作らない。
- 各 feature は `presentation`、`application`、`domain`、`data` の4層を基本とする。実際に必要な層とファイルのみ作成する。
- `presentation → application → domain ← data` の依存方向を守る。Bloc / Cubit は参照のみの処理を含め UseCase を経由し、repository を直接呼ばない。feature 間の直接 import は許可する。
- 設定から開くチュートリアルと規約は、それぞれ `tutorial` と `terms` の画面表示を直接再利用する。再利用する画面自体を共通部品として `core` に移さない。

## 2. 全体構成

```text
apps/mobile/
├── lib/
│   ├── main.dart
│   ├── app/
│   │   ├── app.dart
│   │   ├── di/
│   │   ├── router/
│   │   └── theme/
│   ├── core/
│   │   ├── ai/
│   │   ├── errors/
│   │   ├── logging/
│   │   ├── media/
│   │   ├── models/
│   │   ├── network/
│   │   ├── security/
│   │   ├── speech/
│   │   └── widgets/
│   ├── features/
│   │   ├── splash/
│   │   ├── tutorial/
│   │   ├── terms/
│   │   ├── initial_settings/
│   │   ├── home/
│   │   ├── chat_list/
│   │   ├── chat/
│   │   ├── call_list/
│   │   ├── calling/
│   │   ├── feedback/
│   │   ├── setting/
│   │   └── error/
│   └── l10n/
├── test/
├── integration_test/
├── android/
├── ios/
├── l10n.yaml
└── pubspec.yaml
```

`services/`、`packages/` などリポジトリ全体の配置は [技術スタック §7](../tech-stack.md) を参照する。各 feature の中身は次節以降を参照する。

## 3. 画面仕様と feature の対応

| 画面仕様 | 画面 | 配置 |
|---|---|---|
| SCR-000 | スプラッシュ | `features/splash/` |
| SCR-010 | チュートリアル | `features/tutorial/` |
| SCR-020 | 利用規約・プライバシーポリシー | `features/terms/` |
| SCR-030 | 初期設定 | `features/initial_settings/` |
| SCR-040 | ホーム | `features/home/` |
| SCR-050 | チャット一覧 | `features/chat_list/` |
| SCR-060 | チャット | `features/chat/` |
| SCR-070 | 通話相手一覧 | `features/call_list/` |
| SCR-080 | 通話中 | `features/calling/` |
| SCR-100 | 会話フィードバック | `features/feedback/` |
| SCR-090〜095 | 設定と設定から遷移する各画面 | `features/setting/` |
| SCR-ERR（990） | エラー案内 | `features/error/` |
| CMP-999 | 共通ヘッダー・ボトムナビ | `core/widgets/` |

SCR-ERR の表示は `error` feature に置き、起動失敗の状態は Bloc 設計どおり `StartupBloc` から受け取る。専用 Bloc の作成は前提としない。会話フィードバックはチャットと通話から共通利用する独立 feature とし、画面・状態・生成・保存の責務を置く。

## 4. 各 feature の構成

以下は `chat` の構成例であり、記載されたファイルの実装完了を意味しない。

```text
lib/features/chat/
├── presentation/
│   ├── bloc/
│   │   ├── chat_bloc.dart
│   │   ├── chat_event.dart
│   │   └── chat_state.dart
│   ├── pages/
│   │   └── chat_screen.dart
│   └── widgets/
├── application/
│   └── usecases/
│       └── start_chat_use_case.dart
├── domain/
│   ├── entities/
│   └── repositories/
└── data/
    ├── datasources/
    ├── dtos/
    ├── mappers/
    └── repositories/
```

| 層 | 配置するもの |
|---|---|
| `presentation/` | 画面・画面固有ウィジェット・Bloc / Cubit。`pages/` は画面の配置先であり、画面クラス名は `*Screen` |
| `application/` | UseCase。参照処理も含むアプリケーションの操作 |
| `domain/` | Entity、値オブジェクト、repository インターフェースなど。純粋な Dart とする |
| `data/` | datasource、DTO、mapper、repository 実装 |

`setting` には設定画面と SCR-091〜095 の画面を配置する。`ProfileCubit`、`EntitlementCubit`、`ProfileEditBloc`、`PlanListCubit`、`PlanDetailBloc`、`ContactCubit` などは `setting/presentation/bloc/` 内で責務別に整理する。`StartupBloc` は `splash/presentation/bloc/` に置く。アプリ全体で使う Bloc / Cubit も所有 feature に置き、`app/` で提供する。

## 5. アプリ全体と共通処理

| 配置 | 責務 |
|---|---|
| `app/di/` | get_it の登録。feature ごとの登録を組み合わせる |
| `app/router/` | go_router のルート・ガード・ナビゲーション構成 |
| `app/theme/` | アプリ全体のテーマ |
| `core/ai/`、`core/speech/`、`core/media/` | AI・音声のクライアント側抽象、メディア・権限の横断的な処理。プロンプトはサーバー側で管理 |
| `core/errors/`、`core/network/`、`core/security/`、`core/logging/` | エラー型、通信、トークン保管、機微情報を出力しないログ |
| `core/models/` | 複数 feature で利用する enum・Entity。所有範囲は[共通モデル設計](./005_shared-models-design.md)に従う |
| `core/widgets/` | CMP-999 など複数画面で利用する共通 UI 部品 |
| `l10n/` | UI 表示用の ARB と生成されるローカライズコード。表示言語は端末設定に従い、学習対象言語と区別する |

アプリの通信先は自前のバックエンドとし、API キーをアプリに置かない。課金・利用権限の最終判定と購入検証はサーバー側で行う。

## 6. 命名と生成ファイル

- ディレクトリ名と Dart ファイル名は `snake_case`、型名は `UpperCamelCase`、変数・メソッド名は `lowerCamelCase` とする。詳細は [Dart 命名規約](../../.github/instructions/dart-flutter-naming.instructions.md) に従う。
- 画面クラスは `*Screen`、Bloc / Cubit は `*Bloc` / `*Cubit`、UseCase は動作名 + `UseCase` とする。配置先の `pages/` と画面クラス名は区別する。
- Bloc のファイルは `xxx_bloc.dart`、`xxx_event.dart`、`xxx_state.dart` を基本とし、Cubit は対象に応じた `xxx_cubit.dart` と state ファイルに分ける。
- `*.g.dart`、`*.freezed.dart` とローカライズの生成コードはツールで生成し、手編集しない。
- 既存の `HomePage` / `home_page.dart` は現状の雛形として残っている。設計書の作成だけでは改名せず、関連実装を変更する際に命名規約との整合を確認する。

## 7. テストの配置

`apps/mobile/test/` は対象の `lib/` 構成をミラーし、ファイル名は `<対象>_test.dart` とする。例えば以下のように配置する。

```text
apps/mobile/test/
├── app/
│   └── router/
├── core/
└── features/
    └── chat/
        ├── presentation/
        │   ├── bloc/
        │   │   └── chat_bloc_test.dart
        │   └── pages/
        │       └── chat_screen_test.dart
        ├── application/
        │   └── usecases/
        │       └── start_chat_use_case_test.dart
        └── data/
```

- UseCase・repository・Bloc / Cubit・Widget のテストは、それぞれ対応する層に置く。Bloc テストは `bloc_test`、モックは `mocktail` を用いる。
- `integration_test/` には、起動から初期設定、会話開始などの主要フローを置く。実機またはエミュレーターで実行する。
- テストから実際の AI API やネットワークを呼び出さず、フェイクまたはモックを利用する。

## 8. 現状と未確定事項

- 現在の `apps/mobile/` には Flutter の雛形とホーム画面がある。上記は将来構成の設計であり、今回ファイル移動や feature の実装は行わない。
- `core/models/` と各 feature の `domain/` の境界は、[共通モデル設計](./005_shared-models-design.md)に従う。
- 仕様未作成の画面・機能のディレクトリ、画像などのアセット詳細は、各仕様の確定時に設計する。
