---
applyTo: "**/*.dart"
---

# Flutter / Dart 命名規則

## 目的と適用範囲

本書は Flutter / Dart の命名を統一するための開発規約である。新規作成・変更するすべての `.dart` ファイルに適用する。

- **必須**: Dart 公式の *Effective Dart* に準拠する。
- **プロジェクト規約**: 公式で指定されないアプリ固有の名前は、以下の基準に統一する。
- 既存コードを修正する際は、関連する公開 API の互換性に注意し、無関係な箇所の一括改名は避ける。
- 命名は英語とし、意味が伝わる単語を使用する。不要な略語・型名接頭辞・曖昧な名前を避ける。

## 1. 基本規則（Dart公式）

| 対象 | 規則 | 推奨例 | 非推奨例 |
|---|---|---|---|
| クラス・抽象クラス・Mixin・Enum・Typedef・Extension | `UpperCamelCase` | `UserProfile`, `AuthStatus`, `StringExtension` | `user_profile`, `HTTPService` |
| 変数・フィールド・引数 | `lowerCamelCase` | `userName`, `retryCount` | `user_name`, `strName` |
| 関数・メソッド・getter・setter | `lowerCamelCase` | `saveSettings`, `isReady` | `SaveSettings`, `get_is_ready` |
| 定数（`const`）・`final` | `lowerCamelCase` | `maxRetryCount`, `defaultTimeout` | `MAX_RETRY_COUNT`, `kDefaultTimeout` |
| Enum の値 | `lowerCamelCase` | `AuthStatus.signedIn` | `AuthStatus.SIGNED_IN` |
| Dart ファイル・ディレクトリ・パッケージ | `lowercase_with_underscores` | `login_screen.dart`, `user_profile/` | `LoginScreen.dart`, `user-profile/` |
| import prefix | `lowercase_with_underscores` | `as auth_api` | `as AuthAPI` |
| ライブラリ内 private 宣言 | 先頭に `_` | `_accessToken`, `_refreshToken()` | `privateAccessToken` |

> `lowercase_with_underscores` は一般に `snake_case` と呼ばれる。Dart の `_` による private は **ライブラリ単位** であり、Java の `private` と同義ではない。ローカル変数や引数を private の意味で `_name` としない。

## 2. 略語・語彙

- 同じ概念には同じ単語を使用する。`user` と `account` など意味の異なる単語を安易に混在させない。
- 3文字以上の略語は通常の単語と同様に扱う: `HttpClient`, `ApiService`, `UrlParser`。
- 英語で大文字表記される2文字の略語は、型名などの途中では大文字を保つ: `UI`, `ID`。ただし `lowerCamelCase` の**先頭**では小文字にする: `uiState`, `idMapping`。
- 2文字の略語は公式規則に従い `userID`, `UIElement` と書く。外部 API に由来する `userId` などは境界で既存の名前を維持してよい。
- `tmp`, `data1`, `obj`, `mgr`, `util`, `doSomething` のような曖昧な名前は避ける。
- `strName`, `iCount`, `mUser` など型・スコープを表すプレフィックスは使用しない。

## 3. 変数・定数・真偽値

- 通常の変数・プロパティは名詞句: `selectedLanguage`, `conversationHistory`, `pageCount`。
- `bool` は条件式として自然に読める名前: `isLoading`, `hasPermission`, `canSubmit`, `shouldRetry`。
- できる限り肯定形で表す: `isEnabled` を優先し、`isNotDisabled` は避ける。
- 定数に `k` を付けない。`const defaultTimeout = Duration(seconds: 30);`。
- 単位に意味がある場合は明記する: `timeoutSeconds`, `durationMs`。型から明らかな場合は冗長な単位を避ける。

```dart
const maxRetryCount = 3;
const defaultTimeout = Duration(seconds: 30);

final selectedLanguage = 'en';
bool isLoading = false;
bool canStartConversation = true;
```

## 4. 関数・メソッド

- **副作用が主目的**: 動詞から始める。`saveProfile()`, `startRecording()`, `clearCache()`。
- **値の取得・計算が主目的**: 名詞句または自然な非命令形を選ぶ。`userName`, `calculateTotal()` など、何を返すかが分かる名前にする。
- ただ値を返すためだけの `getXxx()` は避け、適切なら getter を使用する。ただし I/O・非同期取得など取得処理そのものを示す必要がある場合、`fetchUser()` や `loadProfile()` を使用できる。
- 非同期であることを接尾辞 `Async` で繰り返さない。`Future` の返り値で判断する。
- `onPressed`, `onChanged`, `onSubmitted` など Flutter API のイベント名を尊重する。
- `handleSubmit()` のようなハンドラー名は内部処理が明確な場合に限り使用し、業務動作を表せるなら `submitAnswer()` を優先する。

```dart
Future<void> loadConversationHistory() async { /* ... */ }
void startRecording() { /* ... */ }
bool get canSubmit => !isLoading;
```

## 5. Flutter UI の名前（プロジェクト規約）

接尾辞はクラスの責務が明確になる場合にのみ付ける。どの画面にも機械的に `Widget` を付けない。

| 役割 | 推奨パターン | 例 |
|---|---|---|
| 画面 | `*Screen` | `LoginScreen`, `ConversationScreen` |
| 再利用コンポーネント | 意味を表す名詞 | `PrimaryButton`, `LanguageSelector` |
| ダイアログ | `*Dialog` | `DeleteAccountDialog` |
| ボトムシート | `*BottomSheet` | `LanguagePickerBottomSheet` |
| フォーム | `*Form` | `ProfileEditForm` |
| リスト行 | `*Tile` / `*Item` | `ConversationTile` |
| レイアウト | `*Layout` | `AuthenticatedLayout` |
| テーマ | `*Theme` | `AppTheme` |

- 画面クラスには `Screen` を統一採用する。`Page` / `View` との混在は避ける（フレームワークが要求する名前は例外）。
- ファイル名は主要な公開 Widget の名前を snake_case にしたもの: `ConversationScreen` → `conversation_screen.dart`。
- `_RecordingIndicator` のような同一ライブラリ内だけの小さな Widget は private にする。
- `MyWidget`, `CommonWidget`, `BaseWidget` のような責務が不明な名前を原則禁止する。

## 6. アーキテクチャ・データ層（採用時のプロジェクト規約）

以下の接尾辞は**該当するパターンを採用したときだけ**使用し、不要な抽象化を作らない。

| 役割 | 推奨パターン | 例 |
|---|---|---|
| 状態管理 | `*Bloc` / `*Cubit` | `ConversationBloc` |
| Repository | `*Repository` | `ConversationRepository` |
| 外部 API 通信 | `*ApiService` / `*Service` | `SpeechApiService` |
| 状態 | `*State` | `ConversationState` |
| Bloc / Cubit | `*Bloc` / `*Cubit` | `ConversationBloc` |
| DTO | `*Dto` | `ConversationResponseDto` |
| ドメインモデル | 役割を示す名詞 | `Conversation`, `Language` |
| 例外 | `*Exception` | `RecordingException` |
| ユースケース（採用時） | 動作名 + `UseCase` | `StartConversationUseCase` |

- Repository の interface と実装を分ける場合は `ConversationRepository` / `RemoteConversationRepository` など差異を表す。
- 何でも `Manager`, `Helper`, `Utils`, `Common` にまとめない。
- 状態管理ライブラリの生成ファイル・生成規約は、そのライブラリの仕様を優先する。
- `Model` 接尾辞はドメイン型と転送型などを区別する必要があるときだけ使う。

## 7. ファイルとフォルダ

機能単位で整理し、ファイルと主要クラスの対応が分かるようにする。下記は例であり、採用するアーキテクチャに応じて必要な層だけ作成する。

```text
lib/
  app/
    app.dart
    app_router.dart
  core/
    theme/
      app_theme.dart
    widgets/
      primary_button.dart
  features/
    conversation/
      presentation/
        conversation_screen.dart
        conversation_view_model.dart
        widgets/
          recording_indicator.dart
      domain/
        conversation.dart
        conversation_repository.dart
      data/
        remote_conversation_repository.dart
        conversation_api_service.dart
    settings/
      presentation/
        settings_screen.dart
```

- ひとつのファイルには関係する宣言だけを置く。無条件に「1クラス=1ファイル」とはしない。
- テスト名は対象ファイルに合わせる: `conversation_view_model_test.dart`。
- Widget テストも対象に合わせる: `conversation_screen_test.dart`。
- 生成ファイルはツールの慣習に従う: `*.g.dart`, `*.freezed.dart` など。手作業で改名しない。

## 8. アセット・ルート・翻訳キー（プロジェクト規約）

Dart 公式の識別子規則とは別に、次をプロジェクト内で統一する。

| 対象 | ルール | 例 |
|---|---|---|
| 画像・音声などのアセットファイル | `snake_case` | `onboarding_illustration.webp`, `start_sound.mp3` |
| アセットフォルダ | `snake_case` | `assets/images/`, `assets/audio/` |
| ルートパス | `kebab-case` | `/conversation-history` |
| ルート名（Dart 識別子） | `lowerCamelCase` | `conversationHistoryRoute` |
| i18n キー | 使用するローカライズツールに従い一貫した `lowerCamelCase` | `startConversation`, `microphonePermissionTitle` |

> アセットやルートの命名は **Flutter / Dart 公式の必須規則ではない**。既存の API・ローカライズ基盤の規則がある場合はそちらを優先する。

## 9. レビュー時のチェックリスト

- [ ] 型は `UpperCamelCase`、その他の Dart 識別子は原則 `lowerCamelCase` か
- [ ] `.dart` ファイル名・ディレクトリ名は `snake_case` か
- [ ] private 宣言の `_` が適切であり、ローカル変数や引数へ不要に付いていないか
- [ ] bool は条件式として意味が通り、可能なら肯定形か
- [ ] 関数名は副作用と戻り値の目的を適切に表しているか
- [ ] `k` プレフィックス・不要な型プレフィックス・曖昧な略語がないか
- [ ] Widget / ViewModel / Repository / Service の役割が名前から判別できるか
- [ ] 同じ概念に別名を使っていないか
- [ ] ファイル名と主要クラス名が対応しているか
- [ ] 既存の公開 API、生成コード、外部ライブラリ固有の命名を壊していないか
- [ ] `dart format` と `flutter analyze` が通るか

## 10. 参照資料

- [Effective Dart: Style](https://dart.dev/effective-dart/style)
- [Effective Dart: Design](https://dart.dev/effective-dart/design)
- [Flutter: Guide to app architecture](https://docs.flutter.dev/app-architecture/guide)

この文書は「公式規則」と「プロジェクト規約」の両方を含む。矛盾する場合は Dart の公式規則を優先し、例外は明文化する。
