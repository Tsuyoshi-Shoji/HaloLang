import 'dart:convert';

import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/data/drift_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/feedback/data/dio_feedback_repository.dart';
import 'package:halolang/features/feedback/data/local_feedback_repository.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';

class _FakeRemoteFeedbackRepository implements DioFeedbackRepository {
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
    return _feedback;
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
    );

    final restored = await repository.load(conversationId);
    expect(restored?.reasons, isEmpty);
    expect(restored?.strength, isNull);
    expect(restored?.nextStep, isNull);
  });
}
