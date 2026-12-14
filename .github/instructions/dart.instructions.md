---
description: "Dart / Flutter コードのコーディング規約。lib 配下の Dart ファイルを作成・編集するときに使う。"
applyTo: "apps/mobile/lib/**/*.dart"
---
# Dart / Flutter コーディング規約

## 一般
- `print` は使わず、`core/` のロガーを使う。
- `dynamic` や `!`（null 強制）は避ける。やむを得ない場合は理由をコメントする。
- 失敗し得る処理は例外を投げっぱなしにせず、`domain` 層では sealed class の `Result`/`Failure` 型などで表現する。
- Dart 3 の `sealed class`・`switch` 式・パターンマッチ・records を積極的に使い、enum の `switch` は網羅的に書く。
- import はパッケージ形式（`package:halolang/...`）で書く。

## ウィジェット
- `build` メソッドが長くなったらプライベートメソッドではなく**別ウィジェットクラス**に切り出す。
- 可能な限り `const` を付ける。
- `BuildContext` を `await` 後に使う場合は `context.mounted` を確認する。
- 色・文字スタイルは `Theme.of(context)` から取得し、ハードコードしない。
- 表示文字列は `AppLocalizations.of(context)` を使う。
- アクセシビリティ: タップ領域は 48dp 以上、アイコンボタンには `tooltip` / `Semantics` を付ける。

## レイヤー
- 4層は `presentation / application / domain / data`。依存は `presentation → application → domain ← data`。
- `presentation` から `data` を直接 import しない（`application` の usecase 経由）。
- `domain` 層で `package:flutter/...` を import しない。
- DTO（`data`）と Entity（`domain`）は分け、変換は `data` 層の mapper で行う。
