---
description: "Bloc / Cubit の実装規約。Bloc・Cubit・Event・State を作成・編集するときに使う。"
applyTo: "apps/mobile/lib/**/bloc/**/*.dart"
---
# Bloc / Cubit 実装規約

- ファイル構成: `xxx_bloc.dart`, `xxx_event.dart`, `xxx_state.dart`（`part` / `part of` でまとめる）。単純な状態なら Cubit でよい。
- Event は過去形の名前（例: `MessageSent`, `SessionStarted`）。State は名詞（例: `ConversationState`）。
- Event / State は `sealed class` + `final class` か `freezed` で不変にし、等価比較できるようにする。
- State にはロード状態を enum（`initial`, `loading`, `success`, `failure`）または sealed なサブクラスで明示する。
- Bloc は repository / usecase をコンストラクタで受け取る（DI 可能・テスト可能にする）。`BuildContext` や Widget を Bloc に渡さない。
- AI のストリーミング応答は `emit.forEach` / `emit.onEach` を使って購読し、Bloc の close 時に自動解除されるようにする。
- 連打されうる Event（送信ボタンなど）は `bloc_concurrency` の `droppable()` / `restartable()` などで制御する。
- 画面遷移・スナックバー等の一回限りの副作用は `BlocListener` で扱い、`BlocBuilder` の中で行わない。
- `buildWhen` / `listenWhen` / `context.select` で不要な再描画を抑える。
