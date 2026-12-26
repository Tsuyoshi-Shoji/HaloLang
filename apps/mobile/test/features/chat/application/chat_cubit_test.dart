import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/chat/application/chat_cubit.dart';
import 'package:halolang/features/chat/application/chat_state.dart';
import 'package:halolang/features/chat/data/dio_ai_chat_client.dart';
import 'package:halolang/features/chat/data/external_ai_consent_gated_chat_client.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_scenario.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';

import '../../../support/entitlement_test_support.dart';

class _ProfileRepository implements ProfileRepository {
  _ProfileRepository(this.language, this.mode, {this.occupation});

  final LearningLanguage language;
  final ConversationMode mode;
  final Occupation? occupation;

  @override
  Future<Result<Profile?>> load() async => Success((
    displayName: 'Test',
    learningLanguage: language,
    conversationMode: mode,
    occupation: occupation,
  ));

  @override
  Future<Result<String?>> loadPhoto() async => const Success(null);

  @override
  Future<Result<void>> save(Profile profile) async => const Success(null);

  @override
  Future<Result<void>> saveWithPhoto(Profile profile, String? photo) async =>
      const Success(null);
}

class _OccupationLearning implements OccupationLearningRepository {
  _OccupationLearning({this.failure});

  final OccupationLearningFailure? failure;
  final requested = <Occupation>[];

  @override
  Future<OccupationSceneCatalog> fetchScenes(Occupation occupation) async {
    requested.add(occupation);
    if (failure case final failure?) throw failure;
    return OccupationSceneCatalog(
      occupation: occupation,
      scenes: [
        for (final id in ['first_visit', 'price_negotiation'])
          OccupationScene(
            sceneId: id,
            display: {
              SceneDisplayLanguage.ja: SceneDisplay(
                title: id,
                counterpart: '顧客',
                goal: '目標',
              ),
            },
            vocabulary: const [],
          ),
      ],
    );
  }

  @override
  Future<List<LearningRecord>> fetchRecords() async => const [];

  @override
  Future<void> recordScenarioTurn({
    required LearningLanguage learningLanguage,
    required OccupationSceneCatalog catalog,
    required OccupationScene scene,
    required String userText,
  }) async {}

  @override
  Future<void> recordFeedbackHints({
    required LearningLanguage learningLanguage,
    required Occupation occupation,
    required List<FeedbackHint> hints,
  }) async {}

  @override
  Future<void> deleteRecord(LearningLanguage _, Occupation _) async {}

  @override
  Future<void> deleteAllRecords() async {}
}

class _ScriptedChatClient implements AiChatClient {
  final requests = <ChatGenerationRequest>[];
  bool interruptFirstResponse = false;

  @override
  Stream<ChatGenerationEvent> generateResponse(
    ChatGenerationRequest request,
  ) async* {
    requests.add(request);
    yield const ChatResponseStarted();
    if (interruptFirstResponse && requests.length == 1) {
      yield const ChatResponseDelta('途中');
      throw const ChatApiException(ChatFailureKind.interrupted);
    }
    yield const ChatResponseDelta('応答');
    yield const ChatResponseCompleted();
  }
}

void main() {
  test('送信したとき、ストリーミング応答が完了状態になる', () async {
    final client = _ScriptedChatClient();
    final sessions = InMemoryChatSessionRepository();
    final cubit = ChatCubit(
      client,
      LoadProfileUseCase(
        _ProfileRepository(LearningLanguage.en, ConversationMode.daily),
      ),
      sessions,
      idGenerator: _sequentialIds(),
    );
    addTearDown(cubit.close);
    await cubit.loadProfile();

    await cubit.sendMessage('  Hello\nthere  ');

    expect(cubit.state.loadStatus, ChatLoadStatus.ready);
    expect(cubit.state.messages, hasLength(2));
    expect(cubit.state.messages.first.text, 'Hello\nthere');
    expect(cubit.state.messages.first.status, ChatMessageStatus.sent);
    expect(cubit.state.messages.last.text, '応答');
    expect(cubit.state.messages.last.status, ChatMessageStatus.sent);
    expect(client.requests.single.messageText, 'Hello\nthere');
    expect(client.requests.single.partnerId, 'en_male');
    expect(client.requests.single.history, isEmpty);
  });

  test('応答が中断されたとき、再試行で部分応答を置き換えて新しい要求IDを使う', () async {
    final client = _ScriptedChatClient()..interruptFirstResponse = true;
    final sessions = InMemoryChatSessionRepository();
    final cubit = ChatCubit(
      client,
      LoadProfileUseCase(
        _ProfileRepository(LearningLanguage.ja, ConversationMode.business),
      ),
      sessions,
      fetchEntitlement: testFetchEntitlement(Plan.standard),
      idGenerator: _sequentialIds(),
    );
    addTearDown(cubit.close);
    await cubit.loadProfile();
    await cubit.sendMessage('こんにちは');

    final interrupted = cubit.state.messages.last;
    expect(interrupted.status, ChatMessageStatus.interrupted);
    expect(interrupted.text, '途中');
    final initialRequestId = client.requests.single.requestId;

    await cubit.retryMessage(interrupted.id);

    expect(cubit.state.messages.last.status, ChatMessageStatus.sent);
    expect(cubit.state.messages.last.text, '応答');
    expect(client.requests, hasLength(2));
    expect(client.requests.last.requestId, isNot(initialRequestId));
    expect(client.requests.last.messageId, client.requests.first.messageId);
  });

  test('全言語と会話モードでAPIパラメーターを正しく組み立てる', () async {
    for (final language in LearningLanguage.values) {
      for (final mode in ConversationMode.values) {
        final client = _ScriptedChatClient();
        final cubit = ChatCubit(
          client,
          LoadProfileUseCase(_ProfileRepository(language, mode)),
          InMemoryChatSessionRepository(),
          fetchEntitlement: testFetchEntitlement(Plan.standard),
          idGenerator: _sequentialIds(),
        );
        await cubit.loadProfile();
        await cubit.sendMessage('hello');

        final request = client.requests.single;
        expect(request.learningLanguage, language);
        expect(request.conversationMode, mode);
        expect(request.voiceType, 'male');
        expect(
          request.partnerId,
          '${switch (language) {
            LearningLanguage.ja => 'ja',
            LearningLanguage.en => 'en',
            LearningLanguage.zh => 'zh-Hans',
            LearningLanguage.ko => 'ko',
          }}_male',
        );
        await cubit.close();
      }
    }
  });

  test('スタンダードでは男性固定、プレミアム以外は声を変更できない', () async {
    final client = _ScriptedChatClient();
    final cubit = ChatCubit(
      client,
      LoadProfileUseCase(
        _ProfileRepository(LearningLanguage.en, ConversationMode.daily),
      ),
      InMemoryChatSessionRepository(),
      fetchEntitlement: testFetchEntitlement(Plan.standard),
      idGenerator: _sequentialIds(),
    );
    addTearDown(cubit.close);
    await cubit.loadProfile();

    expect(cubit.state.canSend, isTrue);
    expect(cubit.state.canSelectVoice, isFalse);
    cubit.selectVoice(ChatVoiceType.female);
    await cubit.sendMessage('Hello');

    expect(client.requests.single.voiceType, 'male');
  });

  test('2,000 Unicode code pointsを超えるメッセージは送信しない', () async {
    final client = _ScriptedChatClient();
    final sessions = InMemoryChatSessionRepository();
    final cubit = ChatCubit(
      client,
      LoadProfileUseCase(
        _ProfileRepository(LearningLanguage.en, ConversationMode.daily),
      ),
      sessions,
      idGenerator: _sequentialIds(),
    );
    addTearDown(cubit.close);
    await cubit.loadProfile();

    await cubit.sendMessage('😀' * 2001);

    expect(client.requests, isEmpty);
    expect(cubit.state.messages, isEmpty);
    expect(cubit.state.failure?.kind, ChatFailureKind.payloadTooLarge);
  });

  test('一覧から既存会話を開くと設定とメッセージを復元する', () async {
    final sessions = InMemoryChatSessionRepository();
    final client = _ScriptedChatClient();
    final firstCubit = ChatCubit(
      client,
      LoadProfileUseCase(
        _ProfileRepository(LearningLanguage.ko, ConversationMode.business),
      ),
      sessions,
      fetchEntitlement: testFetchEntitlement(Plan.premium),
      idGenerator: _sequentialIds(),
    );
    await firstCubit.loadProfile();
    firstCubit.selectVoice(ChatVoiceType.female);
    await firstCubit.sendMessage('안녕하세요');
    final conversationId = firstCubit.state.conversationId;
    await firstCubit.close();

    final reopenedCubit = ChatCubit(
      client,
      LoadProfileUseCase(
        _ProfileRepository(LearningLanguage.en, ConversationMode.daily),
      ),
      sessions,
      conversationId: conversationId,
      fetchEntitlement: testFetchEntitlement(Plan.free),
    );
    await reopenedCubit.loadProfile();

    expect(reopenedCubit.state.learningLanguage, LearningLanguage.ko);
    expect(reopenedCubit.state.conversationMode, ConversationMode.business);
    expect(reopenedCubit.state.voiceType, ChatVoiceType.female);
    expect(reopenedCubit.state.canSelectVoice, isFalse);
    expect(reopenedCubit.state.messages.map((message) => message.text), [
      '안녕하세요',
      '応答',
    ]);
    await reopenedCubit.sendMessage('다시 안녕하세요');
    expect(client.requests, hasLength(1));
    await reopenedCubit.close();
    await sessions.close();
  });

  group('職業別シナリオ', () {
    ChatCubit buildCubit({
      required _ScriptedChatClient client,
      required _OccupationLearning learning,
      Plan plan = Plan.standard,
      ConversationMode mode = ConversationMode.business,
      Occupation? occupation = Occupation.sales,
      InMemoryChatSessionRepository? sessions,
      String? conversationId,
    }) => ChatCubit(
      client,
      LoadProfileUseCase(
        _ProfileRepository(LearningLanguage.en, mode, occupation: occupation),
      ),
      sessions ?? InMemoryChatSessionRepository(),
      fetchEntitlement: testFetchEntitlement(plan),
      occupationLearning: learning,
      conversationId: conversationId,
      idGenerator: _sequentialIds(),
      randomIndex: (_) => 1,
    );

    test('有料プランのビジネス会話で職業を選択済みのとき、場面を選んで送信できる', () async {
      final client = _ScriptedChatClient();
      final learning = _OccupationLearning();
      final cubit = buildCubit(client: client, learning: learning);
      addTearDown(cubit.close);
      await cubit.loadProfile();

      expect(learning.requested, [Occupation.sales]);
      expect(cubit.state.canSelectScenario, isTrue);
      cubit.selectScene(cubit.state.sceneCatalog!.scenes.first);
      expect(cubit.state.selectedScene?.sceneId, 'first_visit');
      cubit.selectRandomScene();
      expect(cubit.state.selectedScene?.sceneId, 'price_negotiation');

      await cubit.sendMessage('Hello');

      expect(
        client.requests.single.scenario,
        const ChatScenario(
          occupation: Occupation.sales,
          sceneId: 'price_negotiation',
        ),
      );
      expect(cubit.state.canSelectScenario, isFalse);
    });

    test('場面を指定しないを選んだとき、場面なしで送信する', () async {
      final client = _ScriptedChatClient();
      final cubit = buildCubit(client: client, learning: _OccupationLearning());
      addTearDown(cubit.close);
      await cubit.loadProfile();
      cubit
        ..selectRandomScene()
        ..selectScene(null);

      await cubit.sendMessage('Hello');

      expect(cubit.state.scenario, isNull);
      expect(client.requests.single.scenario, isNull);
    });

    final unavailableCases = <String, ChatCubit Function(_OccupationLearning)>{
      'Free プラン': (learning) => buildCubit(
        client: _ScriptedChatClient(),
        learning: learning,
        plan: Plan.free,
      ),
      '日常会話': (learning) => buildCubit(
        client: _ScriptedChatClient(),
        learning: learning,
        mode: ConversationMode.daily,
      ),
      '職業が未選択': (learning) => buildCubit(
        client: _ScriptedChatClient(),
        learning: learning,
        occupation: null,
      ),
      '職業が該当なし': (learning) => buildCubit(
        client: _ScriptedChatClient(),
        learning: learning,
        occupation: Occupation.none,
      ),
    };
    for (final MapEntry(key: label, value: build) in unavailableCases.entries) {
      test('$labelのとき、場面カタログを取得せず場面を選べない', () async {
        final learning = _OccupationLearning();
        final cubit = build(learning);
        addTearDown(cubit.close);
        await cubit.loadProfile();

        expect(learning.requested, isEmpty);
        expect(cubit.state.canSelectScenario, isFalse);
      });
    }

    test('場面カタログの取得に失敗したとき、通常の会話を続けられる', () async {
      final client = _ScriptedChatClient();
      final cubit = buildCubit(
        client: client,
        learning: _OccupationLearning(
          failure: OccupationLearningFailure.unavailable,
        ),
      );
      addTearDown(cubit.close);
      await cubit.loadProfile();

      expect(cubit.state.loadStatus, ChatLoadStatus.ready);
      expect(cubit.state.canSelectScenario, isFalse);
      await cubit.sendMessage('Hello');
      expect(client.requests.single.scenario, isNull);
    });

    test('場面付きの保存済み会話を開いたとき、場面を復元し選び直せない', () async {
      final sessions = InMemoryChatSessionRepository();
      final client = _ScriptedChatClient();
      final first = buildCubit(
        client: client,
        learning: _OccupationLearning(),
        sessions: sessions,
      );
      await first.loadProfile();
      first.selectRandomScene();
      await first.sendMessage('Hello');
      final conversationId = first.state.conversationId;
      await first.close();

      final reopened = buildCubit(
        client: client,
        learning: _OccupationLearning(),
        sessions: sessions,
        conversationId: conversationId,
      );
      await reopened.loadProfile();

      expect(reopened.state.selectedScene?.sceneId, 'price_negotiation');
      expect(reopened.state.canSelectScenario, isFalse);
      await reopened.sendMessage('Again');
      expect(client.requests.last.scenario?.sceneId, 'price_negotiation');
      await reopened.close();
      await sessions.close();
    });
  });

  group('送信失敗の表示と履歴', () {
    final failures = <String, AiChatClient>{
      'API 未設定（UnavailableAiChatClient）': const UnavailableAiChatClient(),
      '通信失敗': _FailingChatClient(
        const ChatApiException(ChatFailureKind.network),
      ),
      'タイムアウト': _FailingChatClient(
        const ChatApiException(ChatFailureKind.timeout),
      ),
      '短時間の利用制限': _FailingChatClient(
        ChatApiException(
          ChatFailureKind.rateLimited,
          retryAt: DateTime.utc(2026, 12, 24, 12),
        ),
      ),
      '月間枠超過': _FailingChatClient(
        const ChatApiException(ChatFailureKind.quotaExceeded),
      ),
      '外部AI同意なし': ExternalAiConsentGatedChatClient(
        _ScriptedChatClient(),
        _ExternalAiSendGate(allowed: false),
      ),
    };
    for (final entry in failures.entries) {
      test('${entry.key}のとき、失敗を表示し送信メッセージを再送可能として端末履歴に残す', () async {
        final sessions = InMemoryChatSessionRepository();
        final cubit = ChatCubit(
          entry.value,
          LoadProfileUseCase(
            _ProfileRepository(LearningLanguage.ko, ConversationMode.daily),
          ),
          sessions,
          idGenerator: _sequentialIds(),
        );
        addTearDown(cubit.close);
        addTearDown(sessions.close);
        await cubit.loadProfile();

        await cubit.sendMessage('안녕하세요');

        final expected = switch (entry.value) {
          UnavailableAiChatClient() => ChatFailureKind.notConfigured,
          ExternalAiConsentGatedChatClient() =>
            ChatFailureKind.externalAiConsentRequired,
          _FailingChatClient(:final failure) => failure.kind,
          _ => throw StateError('unexpected client'),
        };
        expect(cubit.state.failure?.kind, expected);
        if (entry.value case _FailingChatClient(:final failure)) {
          expect(cubit.state.failure?.retryAt, failure.retryAt);
        }
        expect(cubit.state.isGenerating, isFalse);
        expect(cubit.state.messages.map((message) => message.status), [
          ChatMessageStatus.failed,
          ChatMessageStatus.failed,
        ]);
        final saved = sessions.findConversation(cubit.state.conversationId);
        expect(saved?.messages.first.text, '안녕하세요');
        expect(saved?.messages.first.status, ChatMessageStatus.failed);
      });
    }

    test('外部AI同意なしで拒否した送信は、同意後の再送で初めて外部へ送る', () async {
      final delegate = _ScriptedChatClient();
      final gate = _ExternalAiSendGate(allowed: false);
      final sessions = InMemoryChatSessionRepository();
      final cubit = ChatCubit(
        ExternalAiConsentGatedChatClient(delegate, gate),
        LoadProfileUseCase(
          _ProfileRepository(LearningLanguage.zh, ConversationMode.daily),
        ),
        sessions,
        idGenerator: _sequentialIds(),
      );
      addTearDown(cubit.close);
      addTearDown(sessions.close);
      await cubit.loadProfile();

      await cubit.sendMessage('你好');
      expect(delegate.requests, isEmpty);
      final failed = cubit.state.messages.first;

      gate.allowed = true;
      await cubit.retryMessage(failed.id);

      expect(delegate.requests.single.messageText, '你好');
      expect(cubit.state.failure, isNull);
      expect(cubit.state.messages.last.status, ChatMessageStatus.sent);
    });
  });
}

class _FailingChatClient implements AiChatClient {
  _FailingChatClient(this.failure);

  final ChatApiException failure;

  @override
  Stream<ChatGenerationEvent> generateResponse(
    ChatGenerationRequest request,
  ) async* {
    throw failure;
  }
}

class _ExternalAiSendGate implements ExternalAiSendGate {
  _ExternalAiSendGate({required this.allowed});

  bool allowed;

  @override
  Future<bool> allowsExternalSend() async => allowed;
}

String Function() _sequentialIds() {
  var sequence = 0;
  return () => 'id-${sequence++}';
}
