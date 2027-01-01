import 'package:drift/drift.dart' show driftRuntimeOptions;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/chat/data/drift_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_scenario.dart';

ChatConversation _conversation(
  String id, {
  required DateTime updatedAt,
  ChatMessageStatus status = ChatMessageStatus.sent,
  ChatScenario? scenario,
}) => ChatConversation(
  id: id,
  learningLanguage: LearningLanguage.zh,
  voiceType: ChatVoiceType.female,
  conversationMode: ConversationMode.business,
  createdAt: updatedAt,
  updatedAt: updatedAt,
  scenario: scenario,
  messages: [
    ChatMessage(
      id: '$id-user',
      role: ChatMessageRole.user,
      text: '你好',
      createdAt: updatedAt,
      status: ChatMessageStatus.sent,
    ),
    ChatMessage(
      id: '$id-assistant',
      role: ChatMessageRole.assistant,
      text: '你好！',
      createdAt: updatedAt,
      status: status,
      replyToMessageId: '$id-user',
      generationRequestId: 'request',
    ),
  ],
);

void main() {
  driftRuntimeOptions.dontWarnAboutMultipleDatabases = true;
  final now = DateTime.utc(2026, 6, 1, 9);
  late ConversationDatabase database;
  late DriftChatSessionRepository repository;

  setUp(() async {
    database = ConversationDatabase(NativeDatabase.memory());
    repository = DriftChatSessionRepository(database, clock: () => now);
    await repository.load();
  });

  tearDown(() async {
    await repository.close();
    await database.close();
  });

  Future<DriftChatSessionRepository> reopen() async {
    await repository.flush();
    final reopened = DriftChatSessionRepository(database, clock: () => now);
    await reopened.load();
    return reopened;
  }

  test('保存した会話を DB から復元し、生成中だった応答は中断扱いにする', () async {
    final scenario = ChatScenario.tryParse({
      'occupation': Occupation.values.firstWhere((o) => o.hasScenarios).code,
      'sceneId': 'first_visit',
    });
    repository.saveConversation(
      _conversation(
        'a',
        updatedAt: now,
        status: ChatMessageStatus.streaming,
        scenario: scenario,
      ),
    );

    final restored = (await reopen()).findConversation('a')!;

    expect(restored.learningLanguage, LearningLanguage.zh);
    expect(restored.voiceType, ChatVoiceType.female);
    expect(restored.conversationMode, ConversationMode.business);
    expect(restored.updatedAt, now);
    expect(restored.scenario?.sceneId, 'first_visit');
    expect(restored.hasSubmittedRequest, isTrue);
    expect(restored.messages.map((message) => message.text), ['你好', '你好！']);
    expect(restored.messages.last.status, ChatMessageStatus.interrupted);
    expect(restored.messages.last.replyToMessageId, 'a-user');
  });

  test('メッセージのない会話は保存しない', () async {
    repository.saveConversation(
      ChatConversation(
        id: 'empty',
        learningLanguage: LearningLanguage.en,
        voiceType: ChatVoiceType.male,
        conversationMode: ConversationMode.daily,
        createdAt: now,
        updatedAt: now,
      ),
    );

    expect((await reopen()).getConversations(), isEmpty);
  });

  test('会話単位の削除はメッセージとフィードバックも削除する', () async {
    repository
      ..saveConversation(_conversation('a', updatedAt: now))
      ..saveConversation(_conversation('b', updatedAt: now));
    await repository.flush();
    await database
        .into(database.conversationFeedbacks)
        .insert(
          ConversationFeedbackRow(
            conversationId: 'a',
            json: '{}',
            createdAt: now.millisecondsSinceEpoch,
          ),
        );
    final oldPersistentGeneration = await database.readFeedbackGeneration();
    await database.saveDailyFeedback(
      '2026-06-01',
      'chat',
      '{}',
      now,
      expectedPersistentGeneration: oldPersistentGeneration,
    );
    await database.saveDailyFeedback(
      '2026-05-01',
      'call',
      '{}',
      now,
      expectedPersistentGeneration: oldPersistentGeneration,
    );
    final oldGeneration = database.historyGeneration;

    expect(await repository.removeConversation('a'), isTrue);

    expect((await reopen()).getConversations().map((c) => c.id), ['b']);
    expect(
      await database.select(database.conversationFeedbacks).get(),
      isEmpty,
    );
    final messages = await database.select(database.messages).get();
    expect(messages.map((message) => message.conversationId).toSet(), {'b'});
    expect(await database.select(database.dailyFeedbacks).get(), isEmpty);
    await expectLater(
      database.saveDailyFeedback(
        '2026-06-01',
        'chat',
        '{}',
        now,
        expectedHistoryGeneration: oldGeneration,
        expectedPersistentGeneration: oldPersistentGeneration,
      ),
      throwsStateError,
    );
    repository.saveConversation(_conversation('a', updatedAt: now));
    await repository.flush();
    expect(repository.findConversation('a'), isNull);
  });

  test('削除途中の失敗は保留され、再開時に日次と会話を削除する', () async {
    repository.saveConversation(_conversation('a', updatedAt: now));
    await repository.flush();
    await database.saveDailyFeedback(
      '2026-06-01',
      'chat',
      '{}',
      now,
      expectedPersistentGeneration: await database.readFeedbackGeneration(),
    );
    await database.customStatement('''
      CREATE TRIGGER reject_daily_delete BEFORE DELETE ON daily_feedbacks
      BEGIN SELECT RAISE(FAIL, 'injected'); END
    ''');

    await expectLater(
      repository.removeConversation('a'),
      throwsA(isA<ChatApiException>()),
    );
    expect(repository.findConversation('a'), isNull);
    await expectLater(database.loadDailyFeedbacks('2026-06'), throwsStateError);
    expect(
      await database
          .customSelect(
            'SELECT conversation_id FROM pending_individual_history_deletions',
          )
          .get(),
      hasLength(1),
    );
    await database.customStatement('DROP TRIGGER reject_daily_delete');
    await database.resumeIndividualHistoryDeletions();

    expect(await database.loadConversations(), isEmpty);
    expect(await database.loadDailyFeedbacks('2026-06'), isEmpty);
  });

  test('全件削除で DB の会話をすべて削除する', () async {
    repository
      ..saveConversation(_conversation('a', updatedAt: now))
      ..saveConversation(_conversation('b', updatedAt: now));
    final generation = await database.readFeedbackGeneration();
    await database.saveDailyFeedback(
      '2026-06-01',
      'chat',
      '{}',
      now,
      expectedPersistentGeneration: generation,
    );
    await database.saveDailyFeedback(
      '2026-06-01',
      'call',
      '{}',
      now,
      expectedPersistentGeneration: generation,
    );

    await repository.removeAllConversations();

    expect(repository.getConversations(), isEmpty);
    expect((await reopen()).getConversations(), isEmpty);
    expect(await database.select(database.messages).get(), isEmpty);
    expect(await database.select(database.dailyFeedbacks).get(), isEmpty);
  });

  test('全件削除のとき、DB の削除後に鍵を交換する', () async {
    final events = <String>[];
    final rotating = DriftChatSessionRepository(
      database,
      rotateKey: () async {
        events.add(
          'rotate:${(await database.select(database.conversations).get()).length}',
        );
      },
    );
    await rotating.load();
    rotating.saveConversation(_conversation('a', updatedAt: now));

    await rotating.removeAllConversations();

    expect(events, ['rotate:0']);
    await rotating.close();
  });

  test('鍵の交換に失敗したとき、全件削除は失敗を返す', () async {
    final rotating = DriftChatSessionRepository(
      database,
      rotateKey: () async => throw StateError('rotate'),
    );
    await rotating.load();
    rotating.saveConversation(_conversation('a', updatedAt: now));

    await expectLater(
      rotating.removeAllConversations(),
      throwsA(isA<ChatApiException>()),
    );

    expect(rotating.getConversations(), isEmpty);
    expect(await database.select(database.conversations).get(), isEmpty);
    await rotating.close();
  });

  test('最終更新から90日を超えた会話だけを自動削除する', () async {
    const retention = Duration(days: 90);
    repository
      ..saveConversation(
        _conversation(
          'recent',
          updatedAt: now.subtract(retention - const Duration(milliseconds: 1)),
        ),
      )
      ..saveConversation(
        _conversation('kept', updatedAt: now.subtract(retention)),
      )
      ..saveConversation(
        _conversation(
          'expired',
          updatedAt: now.subtract(retention + const Duration(milliseconds: 1)),
        ),
      );

    await repository.deleteExpired(now);

    final kept = unorderedEquals(['recent', 'kept']);
    expect(repository.getConversations().map((c) => c.id), kept);
    expect((await reopen()).getConversations().map((c) => c.id), kept);
  });
}
