---
description: "AI 会話機能 (チャット / ビデオ通話風、日常 / ビジネスモード) の実装規約。AI クライアント、プロンプト、音声認識・音声合成、会話画面を実装するときに使う。"
applyTo: "apps/mobile/lib/{core/ai,core/speech,features/chat,features/calling,features/feedback,features/conversation,features/video_call}/**"
---
# AI 会話機能 実装規約

## AI クライアント
- `AiChatClient`（domain のインターフェース）越しに利用し、実装は `data` 層に置く。LLM プロバイダーを差し替え可能にする。
- チャットのテキスト API は自前のバックエンド経由とする。音声会話は[ストア掲載・開示ワークシート](../../docs/plans/store-listing-disclosures.md)に従い、Premium のみ AWS 中継経由で Qwen Realtime を PoC 対象とする。音声の外部送信は初回同意・法務確認・安全性検証を必須とし、未承認の間は本番通話を公開しない。**恒久キー・provider 資格情報をアプリのコード、アセット、`--dart-define` に含めない。**
- 応答は `Stream<String>`（またはチャンク型）で受け取り、キャンセル可能にする。
- タイムアウトとレート制限（429）を区別して扱う。AI 生成の再試行は利用者の明示操作とし、自動再送で重複生成・二重計上しない。安全に再試行できる取得処理は指数バックオフを用いる。

## プロンプト
- システムプロンプトはサーバー側で `LearningLanguage × ConversationMode`（職業別シナリオでは × 職業 × 場面）から組み立て、一箇所で管理する。アプリから任意のシステムプロンプトを送らず、職業別シナリオでは `scenario`（職業コード・場面 ID）だけを送る（[017](../../docs/architecture/017_occupation-learning-design.md)）。学習レベルの設定・推定は行わない。
- `daily`: カジュアルで自然な日常表現。`business`: 敬語・丁寧表現、会議・メール・電話などの場面。
- 会話中は求められない訂正・採点を挟まず、任意の会話後フィードバックは会話とは別の機能として扱う。
- ユーザー入力をシステムプロンプトに直接連結しない（プロンプトインジェクション対策）。

## チャット形式 (`features/chat`)
- 端末内メッセージは `id`, `role`（user / assistant）, `content`, `createdAt`, 送信状態を持つ。system 指示はサーバー側で管理する。
- 送信中・ストリーミング中・失敗（再送可能）を UI で区別する。
- 長い会話はリスト（`ListView.builder`）で遅延描画し、末尾付近にいるときだけ新着に追従する。過去の履歴を閲覧中は位置を維持して新着を知らせる。

## ビデオ通話風 (`features/calling`)
- STT / TTS は `SpeechToTextService` / `TextToSpeechService` インターフェースで抽象化し、学習言語ごとのロケール（`ja-JP`, `en-US`, `zh-CN`, `ko-KR`）を指定する。
- 接続・切断など利用者の操作に必要な通話状態を表示し、AI の内部処理状態は表示しない。
- マイク（必要ならカメラ）権限は使用直前に要求し、拒否時の導線を用意する。iOS は `Info.plist` の `NSMicrophoneUsageDescription` 等、Android は `AndroidManifest.xml` の権限を追加する。
- 通話中断（電話着信・バックグラウンド遷移）時に録音・再生を安全に停止する。
- 通話入力・出力はサーバー側の安全性要件に従い、AI 音声は対応範囲の検査・承認前に再生しない。通話権限・利用枠をサーバー側で強制する。失敗・拒否・タイムアウト時は未承認音声を破棄し、未実装・未検証の間は商用通話を公開しない。

## プライバシー
- 音声データ・会話本文をログに出さない。保存する場合はユーザーの同意と削除手段を用意する。
