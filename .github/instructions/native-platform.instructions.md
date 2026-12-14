---
description: "iOS / Android ネイティブ設定の規約。Info.plist、AndroidManifest、Gradle、Podfile、権限、署名設定を編集するときに使う。"
applyTo: "apps/mobile/{ios,android}/**"
---
# iOS / Android ネイティブ設定の規約

- 権限を追加するときは iOS と Android の両方を更新する（例: マイク → `NSMicrophoneUsageDescription` と `android.permission.RECORD_AUDIO`）。
- iOS の権限説明文（`*UsageDescription`）は、なぜ必要かをユーザーに分かる日本語で書き、多言語化は `InfoPlist.strings` で行う。
- 署名鍵・keystore・`key.properties`・`GoogleService-Info.plist` 等の秘密情報はコミットしない（`.gitignore` を確認する）。
- Android の `minSdk` / `targetSdk`、iOS の Deployment Target を変更する場合は、影響するパッケージと理由を PR に記載する。
- ネイティブコードの変更は最小限にし、可能な限り Flutter プラグインで解決する。
