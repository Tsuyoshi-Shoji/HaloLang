---
description: "新しい feature をクリーンアーキテクチャ + Bloc の構成で追加する（data / domain / presentation とテストを生成）"
argument-hint: "追加する機能の名前と概要（例: 会話履歴一覧）"
agent: "agent"
---
次の機能を HaloLang に追加してください: **${input:feature:機能の名前と概要}**

[copilot-instructions.md](../copilot-instructions.md) とファイル別ルール（[dart](../instructions/dart.instructions.md), [bloc](../instructions/bloc.instructions.md), [testing](../instructions/testing.instructions.md)）に従ってください。

## 手順
1. 既存の `lib/features/` と `lib/core/` を確認し、再利用できるものを把握する。
2. 実装方針（作成するファイル一覧、Entity / Repository / UseCase / Bloc の責務、必要な新規パッケージ）を短く提示する。
3. `lib/features/<feature>/` に以下を作成する:
   - `application/`: usecase
   - `domain/`: entity, repository インターフェース
   - `data/`: DTO, datasource, repository 実装, mapper
   - `presentation/`: `bloc/`, `pages/`, `widgets/`
4. DI（`get_it`）とルーティング（`go_router`）に登録する。
5. UI 文言を全言語の ARB に追加する。
6. `test/features/<feature>/` に usecase・repository・Bloc・主要ウィジェットのテストを作成する。
7. `dart run build_runner build --delete-conflicting-outputs`, `flutter gen-l10n`, `dart format .`, `flutter analyze`, `flutter test` を実行し、すべて通ることを確認する。

学習言語（ja / en / zh / ko）・会話モード（daily / business）・会話スタイル（chat / videoCall）に関係する機能なら、それぞれの組み合わせでの振る舞いを考慮すること。
