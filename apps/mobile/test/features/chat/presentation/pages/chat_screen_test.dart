import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/features/chat/data/external_ai_consent_gated_chat_client.dart';
import 'package:halolang/features/chat/domain/ai_response_report.dart';
import 'package:halolang/features/chat/application/chat_cubit.dart';
import 'package:halolang/features/chat/application/chat_data_consent.dart';
import 'package:halolang/features/chat/application/chat_state.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/chat/presentation/pages/chat_screen.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:halolang/features/terms/presentation/pages/external_ai_consent_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';

import '../../../../support/entitlement_test_support.dart';

class _ProfileRepository implements ProfileRepository {
  @override
  Future<Result<Profile?>> load() async => Success((
    displayName: 'Test',
    learningLanguage: LearningLanguage.en,
    conversationMode: ConversationMode.daily,
    occupation: null,
  ));

  @override
  Future<Result<String?>> loadPhoto() async => const Success(null);

  @override
  Future<Result<void>> save(Profile profile) async => const Success(null);

  @override
  Future<Result<void>> saveWithPhoto(Profile profile, String? photo) async =>
      const Success(null);
}

class _ChatClient implements AiChatClient {
  const _ChatClient();

  @override
  Stream<ChatGenerationEvent> generateResponse(
    ChatGenerationRequest request,
  ) async* {
    yield const ChatResponseStarted();
    yield const ChatResponseDelta('Hello there!');
    yield const ChatResponseCompleted();
  }
}

class _PendingChatClient implements AiChatClient {
  final controller = StreamController<ChatGenerationEvent>();
  ChatGenerationRequest? request;

  @override
  Stream<ChatGenerationEvent> generateResponse(ChatGenerationRequest request) {
    this.request = request;
    return controller.stream;
  }
}

class _ConsentStore implements SecureSettingsStore {
  final values = <String, String>{};
  bool failRead = false;
  bool failWrite = false;

  @override
  Future<Result<String?>> read(String key) async =>
      failRead ? const Failure(FailureKind.storage) : Success(values[key]);

  @override
  Future<Result<void>> write(String key, String value) async {
    if (failWrite) return const Failure(FailureKind.storage);
    values[key] = value;
    return const Success(null);
  }

  @override
  Future<Result<void>> delete(String key) async {
    values.remove(key);
    return const Success(null);
  }
}

class _CountingChatClient implements AiChatClient {
  int calls = 0;

  @override
  Stream<ChatGenerationEvent> generateResponse(
    ChatGenerationRequest request,
  ) async* {
    calls++;
    yield const ChatResponseStarted();
    yield const ChatResponseDelta('Hello');
    yield const ChatResponseCompleted();
  }
}

void main() {
  testWidgets('会話削除をキャンセルすると履歴が残り、確定すると一覧に戻る', (tester) async {
    final sessions = InMemoryChatSessionRepository();
    final profile = LoadProfileUseCase(_ProfileRepository());
    final cubit = ChatCubit(const _ChatClient(), profile, sessions);
    final otherChat = ChatCubit(const _ChatClient(), profile, sessions);
    await cubit.loadProfile();
    await otherChat.loadProfile();
    final conversationID = cubit.state.conversationId;
    final otherConversationID = otherChat.state.conversationId;
    final router = GoRouter(
      initialLocation: '/chats/new',
      routes: [
        GoRoute(
          path: '/chats/new',
          builder: (_, _) =>
              BlocProvider.value(value: cubit, child: const ChatScreen()),
        ),
        GoRoute(
          path: '/chats',
          builder: (_, _) => const Scaffold(body: Text('Chat list')),
        ),
      ],
    );
    addTearDown(sessions.close);
    addTearDown(cubit.close);
    addTearDown(otherChat.close);
    addTearDown(router.dispose);
    await tester.pumpWidget(
      DefaultAssetBundle(
        bundle: _ChatTestAssetBundle(),
        child: MaterialApp.router(
          routerConfig: router,
          locale: const Locale('en'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
        ),
      ),
    );
    await tester.pumpAndSettle();

    Future<void> openConfirmation() async {
      final moreButton = find.byTooltip('More');
      await tester.tap(moreButton);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete this conversation'));
      await tester.pumpAndSettle();
    }

    await openConfirmation();
    expect(
      find.textContaining('all chat and call daily reviews for every date'),
      findsOneWidget,
    );
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(sessions.findConversation(conversationID), isNotNull);
    expect(find.byType(ChatScreen), findsOneWidget);

    await openConfirmation();
    await tester.tap(
      find.widgetWithText(FilledButton, 'Delete this conversation'),
    );
    await tester.pumpAndSettle();
    expect(sessions.findConversation(conversationID), isNull);
    expect(sessions.findConversation(otherConversationID), isNotNull);
    expect(find.text('Chat list'), findsOneWidget);
  });

  testWidgets('AIの応答生成中は省略記号を表示する', (tester) async {
    var idSequence = 0;
    (String, AiReportReason)? report;
    final client = _PendingChatClient();
    final sessions = InMemoryChatSessionRepository();
    final cubit = ChatCubit(
      client,
      LoadProfileUseCase(_ProfileRepository()),
      sessions,
      fetchEntitlement: testFetchEntitlement(Plan.premium),
      dataConsent: ChatDataConsent(_ConsentStore()),
      idGenerator: () => 'test-${idSequence++}',
    )..loadProfile();
    addTearDown(client.controller.close);
    addTearDown(sessions.close);
    addTearDown(cubit.close);
    await tester.pumpWidget(
      DefaultAssetBundle(
        bundle: _ChatTestAssetBundle(),
        child: MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: BlocProvider.value(
            value: cubit,
            child: ChatScreen(
              reportResponse: (id, reason) async {
                report = (id, reason);
              },
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ChoiceChip, 'Female voice'));
    await tester.pump();
    await tester.enterText(find.byType(TextField), 'Hi!');
    await tester.pump();
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Agree and send'));
    await tester.pump();

    expect(client.request?.voiceType, 'female');
    expect(
      sessions.findConversation(cubit.state.conversationId)?.voiceType.name,
      'female',
    );
    expect(find.byType(ChoiceChip), findsNothing);
    expect(find.text('...'), findsOneWidget);
    expect(find.text('Generating response...'), findsNothing);

    client.controller.add(const ChatResponseStarted());
    client.controller.add(const ChatResponseDelta('Hello'));
    await tester.pump();
    expect(find.text('Hello'), findsOneWidget);
    expect(find.text('...'), findsOneWidget);
    expect(find.text('Report response'), findsNothing);

    client.controller.add(const ChatResponseCompleted());
    await tester.pumpAndSettle();
    expect(find.text('...'), findsNothing);
    await tester.tap(find.text('Report response'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Dangerous or harmful content'));
    await tester.pumpAndSettle();
    expect(report, (client.request!.requestId, AiReportReason.harmful));
    expect(find.text('Your report was received.'), findsOneWidget);
  });

  testWidgets('チャット画面で送信中・ストリーミング応答を表示する', (tester) async {
    var idSequence = 0;
    final sessions = InMemoryChatSessionRepository();
    final cubit = ChatCubit(
      const _ChatClient(),
      LoadProfileUseCase(_ProfileRepository()),
      sessions,
      dataConsent: ChatDataConsent(_ConsentStore()),
      idGenerator: () => 'test-${idSequence++}',
    )..loadProfile();
    addTearDown(cubit.close);
    addTearDown(sessions.close);
    await tester.pumpWidget(
      DefaultAssetBundle(
        bundle: _ChatTestAssetBundle(),
        child: MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: BlocProvider.value(value: cubit, child: const ChatScreen()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(cubit.state.loadStatus, ChatLoadStatus.ready);
    expect(find.widgetWithText(ChoiceChip, 'Female voice'), findsNothing);

    expect(
      find.text(
        'Conversations are kept only while the app is running and are not saved to your device. They disappear when you close the app.',
      ),
      findsOneWidget,
    );
    await tester.enterText(find.byType(TextField), 'Hi!');
    await tester.pump();
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller?.text,
      'Hi!',
    );
    final sendButton = find.ancestor(
      of: find.byTooltip('Send message'),
      matching: find.byType(IconButton),
    );
    expect(tester.widget<IconButton>(sendButton).onPressed, isNotNull);
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(find.text('Share chat messages with AI'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(cubit.state.messages, isEmpty);
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller?.text,
      'Hi!',
    );

    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Agree and send'));
    await tester.pumpAndSettle();

    expect(cubit.state.messages.map((message) => message.text), [
      'Hi!',
      'Hello there!',
    ]);
    expect(find.text('Hi!'), findsOneWidget);
    expect(find.text('Hello there!'), findsOneWidget);
  });

  testWidgets('同意を保存すると別の会話でも再表示せず、旧版では再確認する', (tester) async {
    final store = _ConsentStore();
    final client = _CountingChatClient();
    final sessions = InMemoryChatSessionRepository();
    final cubits = <ChatCubit>[];
    addTearDown(() async {
      for (final cubit in cubits) {
        await cubit.close();
      }
      await sessions.close();
    });

    Future<void> openNewChat() async {
      final cubit = ChatCubit(
        client,
        LoadProfileUseCase(_ProfileRepository()),
        sessions,
        dataConsent: ChatDataConsent(store),
      );
      cubits.add(cubit);
      await cubit.loadProfile();
      await tester.pumpWidget(
        DefaultAssetBundle(
          bundle: _ChatTestAssetBundle(),
          child: MaterialApp(
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: BlocProvider.value(
              value: cubit,
              child: ChatScreen(key: ValueKey(cubits.length)),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    Future<void> send(String text) async {
      await tester.tap(find.byType(TextField));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), text);
      await tester.pump();
      await tester.tap(find.byTooltip('Send message'));
      await tester.pumpAndSettle();
    }

    await openNewChat();
    await send('First');
    expect(find.text('Share chat messages with AI'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Agree and send'));
    await tester.pumpAndSettle();
    expect(client.calls, 1);
    await send('Second');
    expect(find.text('Share chat messages with AI'), findsNothing);
    expect(client.calls, 2);

    await openNewChat();
    await send('Third');
    expect(find.text('Share chat messages with AI'), findsNothing);
    expect(client.calls, 3);

    store.values['chat_data_consent_memory'] = 'old';
    await openNewChat();
    await send('Fourth');
    expect(find.text('Share chat messages with AI'), findsOneWidget);
    expect(client.calls, 3);
    await tester.tap(find.widgetWithText(FilledButton, 'Agree and send'));
    await tester.pumpAndSettle();
    expect(client.calls, 4);
  });

  testWidgets('同意の読み書きに失敗した場合は送信しない', (tester) async {
    final store = _ConsentStore()..failRead = true;
    final client = _CountingChatClient();
    final sessions = InMemoryChatSessionRepository();
    final cubit = ChatCubit(
      client,
      LoadProfileUseCase(_ProfileRepository()),
      sessions,
      dataConsent: ChatDataConsent(store),
    );
    addTearDown(cubit.close);
    addTearDown(sessions.close);
    await cubit.loadProfile();
    await tester.pumpWidget(
      DefaultAssetBundle(
        bundle: _ChatTestAssetBundle(),
        child: MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: BlocProvider.value(value: cubit, child: const ChatScreen()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Hello');
    await tester.pump();
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(find.text('Share chat messages with AI'), findsNothing);
    expect(client.calls, 0);
    expect(cubit.state.messages, isEmpty);
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();

    store.failRead = false;
    store.failWrite = true;
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Agree and send'));
    await tester.pumpAndSettle();
    expect(client.calls, 0);
    expect(cubit.state.messages, isEmpty);
    expect(store.values, isEmpty);
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller?.text,
      'Hello',
    );
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();

    store.failWrite = false;
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(find.text('Share chat messages with AI'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Agree and send'));
    await tester.pumpAndSettle();
    expect(client.calls, 1);
  });

  testWidgets('一括同意を拒否すると送信を拒否し、再確認画面で同意すると再送できる', (tester) async {
    final store = _ConsentStore()
      ..values[ExternalAiConsent.storageKey] = 'declined:1'
      ..values['chat_data_consent_memory'] = ChatDataConsent.noticeVersion;
    final client = _CountingChatClient();
    final sessions = InMemoryChatSessionRepository();
    final cubit = ChatCubit(
      ExternalAiConsentGatedChatClient(client, ExternalAiConsent(store)),
      LoadProfileUseCase(_ProfileRepository()),
      sessions,
      dataConsent: ChatDataConsent(store),
    );
    final router = GoRouter(
      initialLocation: '/chats/new',
      routes: [
        GoRoute(
          path: '/chats/new',
          builder: (_, _) =>
              BlocProvider.value(value: cubit, child: const ChatScreen()),
        ),
        GoRoute(
          path: '/external-ai-consent-review',
          builder: (_, _) => BlocProvider(
            create: (_) => ExternalAiConsentCubit(ExternalAiConsent(store)),
            child: const ExternalAiConsentScreen(review: true),
          ),
        ),
      ],
    );
    addTearDown(sessions.close);
    addTearDown(cubit.close);
    addTearDown(router.dispose);
    await cubit.loadProfile();
    await tester.pumpWidget(
      DefaultAssetBundle(
        bundle: _ChatTestAssetBundle(),
        child: MaterialApp.router(
          routerConfig: router,
          locale: const Locale('en'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField), 'Hello');
    await tester.pump();
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();

    expect(client.calls, 0);
    expect(
      find.text('To use chat, you need to agree to processing by external AI.'),
      findsOneWidget,
    );
    expect(
      cubit.state.failure?.kind,
      ChatFailureKind.externalAiConsentRequired,
    );

    await tester.tap(find.text('Review external AI processing'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Agree'));
    await tester.pumpAndSettle();

    expect(find.byType(ChatScreen), findsOneWidget);
    expect(
      store.values[ExternalAiConsent.storageKey],
      ExternalAiConsent.noticeVersion,
    );
    expect(client.calls, 0);

    await cubit.retryMessage(cubit.state.messages.first.id);
    await tester.pumpAndSettle();

    expect(client.calls, 1);
    expect(cubit.state.failure, isNull);
    expect(
      find.text('To use chat, you need to agree to processing by external AI.'),
      findsNothing,
    );
    expect(cubit.state.messages.first.status, ChatMessageStatus.sent);
    expect(cubit.state.messages.last.status, ChatMessageStatus.sent);
  });
}

class _ChatTestAssetBundle extends CachingAssetBundle {
  static const _avatarPath =
      'assets/images/ai-icons/english-men-ordinary-icon.png';
  static const _femaleAvatarPath =
      'assets/images/ai-icons/english-women-ordinary-icon.png';
  static final _manifest = const StandardMessageCodec().encodeMessage({
    _avatarPath: [
      {'asset': _avatarPath, 'dpr': 1.0},
    ],
    _femaleAvatarPath: [
      {'asset': _femaleAvatarPath, 'dpr': 1.0},
    ],
  })!;
  static final _pixel = Uint8List.fromList(
    base64Decode(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    ),
  );

  @override
  Future<ByteData> load(String key) async {
    if (key == 'AssetManifest.bin') return _manifest;
    if (key == _avatarPath || key == _femaleAvatarPath) {
      return ByteData.sublistView(_pixel);
    }
    throw FlutterError('Test asset not found: $key');
  }
}
