import 'dart:async';
import 'dart:convert';

import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/storage/daily_feedback_retention.dart';
import 'package:halolang/features/chat/data/drift_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/feedback/data/dio_feedback_repository.dart';
import 'package:halolang/features/feedback/data/local_feedback_repository.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';

class _FakeRemoteFeedbackRepository implements DioFeedbackRepository {
  Completer<ConversationFeedback>? pending;
  String? path;
  LearningLanguage? language;
  ConversationMode? mode;
  List<String>? messages;
  DateTime? date;
  bool? forCall;

  @override
  Future<ConversationFeedback> generateFromMessages({
    required String path,
    required LearningLanguage learningLanguage,
    required ConversationMode conversationMode,
    required List<String> messages,
    DateTime? date,
    bool forCall = false,
  }) async {
    this.path = path;
    language = learningLanguage;
    mode = conversationMode;
    this.messages = List.unmodifiable(messages);
    this.date = date;
    this.forCall = forCall;
    return pending?.future ?? _feedback;
  }
}

final _feedback = ConversationFeedback(
  scores: {
    FeedbackAxis.vocabulary: 3,
    FeedbackAxis.structure: 4,
    FeedbackAxis.clarity: 3,
    FeedbackAxis.grammar: null,
    FeedbackAxis.naturalness: 2,
  },
  hints: [FeedbackHint.addReason],
  reasons: {
    FeedbackAxis.vocabulary: 'Uses several topic-specific words.',
    FeedbackAxis.structure: 'Connects events in a clear order.',
    FeedbackAxis.clarity: 'The ideas are easy to understand.',
    FeedbackAxis.grammar: 'There is not enough evidence.',
    FeedbackAxis.naturalness: 'Uses a common expression.',
  },
  evidenceMessageIndices: {
    FeedbackAxis.vocabulary: [const FeedbackEvidence(messageIndex: 0)],
    FeedbackAxis.structure: [
      const FeedbackEvidence(messageIndex: 0),
      const FeedbackEvidence(messageIndex: 1),
    ],
    FeedbackAxis.clarity: [const FeedbackEvidence(messageIndex: 1)],
    FeedbackAxis.grammar: const [],
    FeedbackAxis.naturalness: [const FeedbackEvidence(messageIndex: 1)],
  },
  strength: 'You describe an experience clearly.',
  strengthEvidenceMessageIndices: [const FeedbackEvidence(messageIndex: 0)],
  nextStep: 'Try adding a reason to an opinion.',
  nextStepEvidenceMessageIndices: [const FeedbackEvidence(messageIndex: 1)],
  createdAt: DateTime.utc(2026, 12, 15),
);

void main() {
  late ConversationDatabase database;
  late DriftChatSessionRepository sessions;
  late _FakeRemoteFeedbackRepository remote;
  late LocalFeedbackRepository repository;

  setUp(() async {
    database = ConversationDatabase(NativeDatabase.memory());
    sessions = DriftChatSessionRepository(database);
    await sessions.load();
    sessions.saveConversation(
      ChatConversation(
        id: '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570',
        learningLanguage: LearningLanguage.en,
        voiceType: ChatVoiceType.female,
        conversationMode: ConversationMode.daily,
        createdAt: DateTime.utc(2026, 12, 15),
        updatedAt: DateTime.utc(2026, 12, 15),
        messages: [
          ChatMessage(
            id: 'user-1',
            role: ChatMessageRole.user,
            text: 'I went to a music festival.',
            createdAt: DateTime.utc(2026, 12, 15),
            status: ChatMessageStatus.sent,
          ),
          ChatMessage(
            id: 'assistant-1',
            role: ChatMessageRole.assistant,
            text: 'That sounds fun!',
            createdAt: DateTime.utc(2026, 12, 15),
            status: ChatMessageStatus.sent,
          ),
          ChatMessage(
            id: 'user-2',
            role: ChatMessageRole.user,
            text: 'I enjoyed the evening concert with my friends.',
            createdAt: DateTime.utc(2026, 12, 15),
            status: ChatMessageStatus.sent,
          ),
          ChatMessage(
            id: 'user-3',
            role: ChatMessageRole.user,
            text: 'The lively band played several jazz standards.',
            createdAt: DateTime.utc(2026, 12, 15),
            status: ChatMessageStatus.sent,
          ),
        ],
      ),
    );
    await sessions.flush();
    remote = _FakeRemoteFeedbackRepository();
    repository = LocalFeedbackRepository(
      remote: remote,
      database: database,
      sessions: sessions,
      occupationLearning: null,
      clock: () => DateTime.utc(2026, 12, 16),
    );
  });

  tearDown(() async {
    await sessions.close();
    await database.close();
  });

  test('個別結果は利用者発話だけを API に渡し、端末内へ保存・削除する', () async {
    final result = await repository.generate(
      '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570',
    );

    expect(result.scores[FeedbackAxis.grammar], isNull);
    expect(remote.path, '/v1/feedback/generate');
    expect(remote.language, LearningLanguage.en);
    expect(remote.mode, ConversationMode.daily);
    expect(remote.messages, [
      'I went to a music festival.',
      'I enjoyed the evening concert with my friends.',
      'The lively band played several jazz standards.',
    ]);
    expect(remote.date, isNull);
    expect(remote.forCall, isFalse);
    final restored = await repository.load(
      '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570',
    );
    expect(restored?.reasons[FeedbackAxis.vocabulary], isNotNull);
    expect(restored?.strength, _feedback.strength);
    expect(
      restored
          ?.evidenceMessageIndices[FeedbackAxis.vocabulary]
          ?.single
          .messageIndex,
      0,
    );

    await repository.delete('3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570');
    expect(
      await repository.load('3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570'),
      isNull,
    );
  });

  test('通話の日次集約は根拠に通話番号を付ける', () async {
    final date = DateTime(2026, 12, 15);
    final messages = [
      'I went to a music festival.',
      'I enjoyed the evening concert with my friends.',
      'The lively band played several jazz standards.',
    ];
    final first = await repository.submitCallForDay(
      date: date,
      sessionId: 'session-one',
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      messages: messages,
    );
    expect(
      first.evidenceMessageIndices[FeedbackAxis.vocabulary]?.first.sessionIndex,
      1,
    );

    final second = await repository.submitCallForDay(
      date: date,
      sessionId: 'session-two',
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      messages: messages,
    );
    expect(
      second.evidenceMessageIndices[FeedbackAxis.vocabulary]?.map(
        (item) => item.sessionIndex,
      ),
      [1, 2],
    );
  });

  test('旧形式の保存済み結果を詳細フィールドなしで読み込む', () async {
    const conversationId = '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570';
    await database.saveConversationFeedback(
      conversationId,
      jsonEncode({
        'createdAt': DateTime.utc(2026, 12, 15).millisecondsSinceEpoch,
        'scores': {
          'vocabulary': 3,
          'structure': null,
          'clarity': null,
          'grammar': null,
          'naturalness': null,
        },
        'hints': ['addReason'],
      }),
      DateTime.utc(2026, 12, 15),
      expectedPersistentGeneration: await database.readFeedbackGeneration(),
    );

    final restored = await repository.load(conversationId);
    expect(restored?.reasons, isEmpty);
    expect(restored?.strength, isNull);
    expect(restored?.nextStep, isNull);
  });

  test('生成から90日に達した日次結果を会話なしでも削除する', () async {
    final now = DateTime.utc(2027, 1, 2);
    final cutoff = now.subtract(const Duration(days: 90));
    for (final (date, createdAt) in [
      ('2026-10-01', cutoff.subtract(const Duration(milliseconds: 1))),
      ('2026-10-02', cutoff),
      ('2026-10-03', cutoff.add(const Duration(milliseconds: 1))),
    ]) {
      for (final kind in ['chat', 'call']) {
        final value = {
          'createdAt': createdAt.millisecondsSinceEpoch,
          'scores': <String, Object?>{},
          'hints': <String>[],
        };
        await database.saveDailyFeedback(
          date,
          kind,
          kind == 'chat'
              ? jsonEncode(value)
              : jsonEncode({
                  'sessions': {'synthetic': value},
                  'feedback': value,
                }),
          createdAt,
          expectedPersistentGeneration: await database.readFeedbackGeneration(),
        );
      }
    }

    await DailyFeedbackRetention(database).deleteExpired(now);

    final rows = await database.loadDailyFeedbacks('2026-10');
    expect(
      rows.map((row) => '${row.date}:${row.kind}'),
      unorderedEquals(['2026-10-03:call', '2026-10-03:chat']),
    );
  });

  for (final forCall in [false, true]) {
    test('全会話削除中に日次${forCall ? '通話' : 'チャット'}生成が完了しても再保存しない', () async {
      final pending = remote.pending = Completer<ConversationFeedback>();
      final generating = forCall
          ? repository.submitCallForDay(
              date: DateTime(2026, 12, 15),
              sessionId: 'session-late',
              learningLanguage: LearningLanguage.en,
              conversationMode: ConversationMode.daily,
              messages: [
                'I went to a music festival.',
                'I enjoyed the evening concert with my friends.',
                'The lively band played several jazz standards.',
              ],
            )
          : repository.generateChatForDay(
              date: DateTime(2026, 12, 15),
              startAt: DateTime.utc(2026, 12, 15),
              endAt: DateTime.utc(2026, 12, 16),
            );
      final failure = expectLater(
        generating,
        throwsA(FeedbackFailure.unavailable),
      );
      for (var attempt = 0; attempt < 20 && remote.path == null; attempt++) {
        await Future<void>.delayed(Duration.zero);
      }
      expect(remote.path, isNotNull);

      await sessions.removeAllConversations();
      pending.complete(_feedback);
      await failure;

      expect(await database.loadDailyFeedbacks('2026-12'), isEmpty);
    });
  }

  test('通話集約の旧行も最古セッションが90日に達したら削除する', () async {
    final now = DateTime.utc(2027, 1, 2);
    final oldest = now.subtract(const Duration(days: 90));
    Map<String, Object?> stored(DateTime createdAt) => {
      'createdAt': createdAt.millisecondsSinceEpoch,
      'scores': <String, Object?>{},
      'hints': <String>[],
    };
    await database.saveDailyFeedback(
      '2026-10-01',
      'call',
      jsonEncode({
        'sessions': {'older': stored(oldest), 'newer': stored(now)},
        'feedback': stored(now),
      }),
      now,
      expectedPersistentGeneration: await database.readFeedbackGeneration(),
    );

    await DailyFeedbackRetention(database).deleteExpired(now);

    expect(await database.loadDailyFeedbacks('2026-10'), isEmpty);
  });

  test('通話集約の保持補正は読込後の上書き・削除を取り消さない', () async {
    final now = DateTime.utc(2027, 1, 2);
    final oldest = now.subtract(const Duration(days: 90));
    await database.saveDailyFeedback(
      '2026-10-01',
      'call',
      '{"old":true}',
      now,
      expectedPersistentGeneration: await database.readFeedbackGeneration(),
    );
    final previous = (await database.loadDailyFeedbacks('2026-10')).single;
    await database.saveDailyFeedback(
      '2026-10-01',
      'call',
      '{"new":true}',
      now,
      expectedPersistentGeneration: await database.readFeedbackGeneration(),
    );

    await database.tightenDailyFeedbackRetentionStart(
      previous,
      oldest.millisecondsSinceEpoch,
    );

    final current = (await database.loadDailyFeedbacks('2026-10')).single;
    expect(current.createdAt, now.millisecondsSinceEpoch);
    expect(current.json, '{"new":true}');
    await database.deleteDailyFeedback('2026-10-01', 'call');
    await database.tightenDailyFeedbackRetentionStart(
      previous,
      oldest.millisecondsSinceEpoch,
    );
    expect(await database.loadDailyFeedbacks('2026-10'), isEmpty);
  });

  test('通話集約の保存は既存集約の最古起算日を引き継ぐ', () async {
    final oldest = DateTime.utc(2026, 12, 1);
    final newer = DateTime.utc(2026, 12, 10);
    Map<String, Object?> stored(DateTime createdAt) => {
      'createdAt': createdAt.millisecondsSinceEpoch,
      'scores': <String, Object?>{},
      'hints': <String>[],
    };
    await database.saveDailyFeedback(
      '2026-12-15',
      'call',
      jsonEncode({
        'sessions': {'older': stored(newer)},
        'feedback': stored(oldest),
      }),
      newer,
      expectedPersistentGeneration: await database.readFeedbackGeneration(),
    );

    await repository.submitCallForDay(
      date: DateTime(2026, 12, 15),
      sessionId: 'fresh',
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      messages: const [
        'I went to a music festival.',
        'I enjoyed the evening concert with my friends.',
        'The lively band played several jazz standards.',
      ],
    );

    final row = (await database.loadDailyFeedbacks('2026-12')).single;
    expect(row.createdAt, oldest.millisecondsSinceEpoch);
  });

  test('通話集約の起算不能行は検出時に削除する', () async {
    final now = DateTime.utc(2027, 1, 2);
    await database.saveDailyFeedback(
      '2026-10-01',
      'call',
      '{invalid-json',
      now.subtract(const Duration(days: 180)),
      expectedPersistentGeneration: await database.readFeedbackGeneration(),
    );

    await DailyFeedbackRetention(database).deleteExpired(now);

    expect(await database.loadDailyFeedbacks('2026-10'), isEmpty);
  });

  test('チャット日次の不正日時と期限切れだけ削除する', () async {
    final now = DateTime.utc(2027, 1, 2);
    final cutoff = now.subtract(const Duration(days: 90));
    for (final (date, createdAt) in [
      ('2026-10-01', now.add(const Duration(milliseconds: 1))),
      ('2026-10-02', DateTime.fromMillisecondsSinceEpoch(0, isUtc: true)),
      ('2026-10-03', DateTime.fromMillisecondsSinceEpoch(-1, isUtc: true)),
      ('2026-10-04', cutoff),
      ('2026-10-05', cutoff.add(const Duration(milliseconds: 1))),
    ]) {
      await database.saveDailyFeedback(
        date,
        'chat',
        jsonEncode({'createdAt': createdAt.millisecondsSinceEpoch}),
        createdAt,
        expectedPersistentGeneration: await database.readFeedbackGeneration(),
      );
    }
    final stored = {
      'createdAt': cutoff.millisecondsSinceEpoch,
      'scores': <String, Object?>{},
      'hints': <String>[],
    };
    await database.saveDailyFeedback(
      '2026-10-01',
      'call',
      jsonEncode({
        'sessions': {'synthetic': stored},
        'feedback': stored,
      }),
      cutoff,
      expectedPersistentGeneration: await database.readFeedbackGeneration(),
    );

    await DailyFeedbackRetention(database).deleteExpired(now);

    final rows = await database.loadDailyFeedbacks('2026-10');
    expect(rows.map((row) => '${row.date}:${row.kind}'), ['2026-10-05:chat']);
  });
}
