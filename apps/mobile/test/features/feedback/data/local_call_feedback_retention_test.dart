import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/storage/daily_feedback_retention.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/feedback/data/dio_feedback_repository.dart';
import 'package:halolang/features/feedback/data/local_feedback_repository.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:mocktail/mocktail.dart';

class _Sessions extends Mock implements ChatSessionRepository {}

class _Remote implements DioFeedbackRepository {
  _Remote(this.respond);

  final Future<ConversationFeedback> Function() respond;

  @override
  Future<ConversationFeedback> generateFromMessages({
    required String path,
    required LearningLanguage learningLanguage,
    required ConversationMode conversationMode,
    required List<String> messages,
    DateTime? date,
    bool forCall = false,
  }) => respond();
}

class _Database extends Mock implements ConversationDatabase {
  _Database() {
    when(() => historyGeneration).thenReturn(0);
    when(readFeedbackGeneration).thenAnswer((_) async {
      if (deletionPending) throw StateError('deletion_pending');
      return persistentGeneration;
    });
    when(() => verifyFeedbackSources(any(), any())).thenAnswer((
      invocation,
    ) async {
      if (deletionPending ||
          invocation.positionalArguments[0] != persistentGeneration) {
        throw StateError('generation_changed');
      }
    });
    when(() => loadDailyFeedbacks(any())).thenAnswer((invocation) async {
      final month = invocation.positionalArguments[0] as String;
      return rows.where((row) => row.date.startsWith('$month-')).toList();
    });
    when(loadDailyFeedbacksForRetention).thenAnswer((_) async => [...rows]);
    when(() => deleteDailyFeedbackIfUnchanged(any())).thenAnswer((
      invocation,
    ) async {
      final row = invocation.positionalArguments[0] as DailyFeedbackRow;
      return rows.remove(row) ? 1 : 0;
    });
    when(
      () => saveDailyFeedback(
        any(),
        any(),
        any(),
        any(),
        expectedHistoryGeneration: any(named: 'expectedHistoryGeneration'),
        expectedPersistentGeneration: any(
          named: 'expectedPersistentGeneration',
        ),
      ),
    ).thenAnswer((invocation) async {
      await beforeSave?.call();
      if (deletionPending ||
          invocation.namedArguments[#expectedPersistentGeneration] !=
              persistentGeneration) {
        throw StateError('generation_changed');
      }
      final date = invocation.positionalArguments[0] as String;
      final kind = invocation.positionalArguments[1] as String;
      rows.removeWhere((row) => row.date == date && row.kind == kind);
      rows.add(
        DailyFeedbackRow(
          date: date,
          kind: kind,
          json: invocation.positionalArguments[2] as String,
          createdAt: (invocation.positionalArguments[3] as DateTime)
              .millisecondsSinceEpoch,
        ),
      );
    });
    when(() => tightenDailyFeedbackRetentionStart(any(), any())).thenAnswer((
      invocation,
    ) async {
      await beforeTighten?.call();
      final previous = invocation.positionalArguments[0] as DailyFeedbackRow;
      final index = rows.indexOf(previous);
      if (index >= 0) {
        rows[index] = previous.copyWith(
          createdAt: invocation.positionalArguments[1] as int,
        );
        repairs++;
      }
    });
    when(
      () => deleteDailyFeedbacksCreatedOnOrBefore(
        any(),
        verifiedCallDates: any(named: 'verifiedCallDates'),
        verifiedChatDates: any(named: 'verifiedChatDates'),
      ),
    ).thenAnswer((invocation) async {
      final cutoff = invocation.positionalArguments[0] as DateTime;
      final verified =
          invocation.namedArguments[#verifiedCallDates] as Set<String>;
      final verifiedChats =
          invocation.namedArguments[#verifiedChatDates] as Set<String>;
      rows.removeWhere(
        (row) =>
            row.createdAt <= cutoff.millisecondsSinceEpoch &&
            ((row.kind == 'chat' && verifiedChats.contains(row.date)) ||
                (row.kind == 'call' && verified.contains(row.date))),
      );
    });
  }

  final rows = <DailyFeedbackRow>[];
  int repairs = 0;
  int persistentGeneration = 0;
  bool deletionPending = false;
  Future<void> Function()? beforeSave;
  Future<void> Function()? beforeTighten;
}

ConversationFeedback _feedback(DateTime createdAt, String reason) =>
    ConversationFeedback(
      scores: {FeedbackAxis.clarity: 3},
      hints: const [],
      createdAt: createdAt,
      reasons: {FeedbackAxis.clarity: reason},
    );

Map<String, Object?> _stored(DateTime createdAt) => {
  'createdAt': createdAt.millisecondsSinceEpoch,
  'scores': <String, Object?>{},
  'hints': <String>[],
};

DailyFeedbackRow _legacyRow(DateTime oldest, DateTime latest) =>
    DailyFeedbackRow(
      date: '2026-10-01',
      kind: 'call',
      createdAt: latest.millisecondsSinceEpoch,
      json: jsonEncode({
        'sessions': {'older': _stored(oldest), 'newer': _stored(latest)},
        'feedback': _stored(latest),
      }),
    );

Future<ConversationFeedback> _submit(
  LocalFeedbackRepository repository,
  String sessionId,
) => repository.submitCallForDay(
  date: DateTime(2026, 10, 1),
  sessionId: sessionId,
  learningLanguage: LearningLanguage.en,
  conversationMode: ConversationMode.daily,
  messages: const [
    'I went to a music festival.',
    'I enjoyed the evening concert with my friends.',
    'The lively band played several jazz standards.',
  ],
);

void main() {
  setUpAll(() {
    registerFallbackValue(DateTime.utc(2020));
    registerFallbackValue(<String>{});
    registerFallbackValue(<String>[]);
    registerFallbackValue(
      const DailyFeedbackRow(date: '', kind: 'call', json: '{}', createdAt: 1),
    );
  });

  test('削除保留中は生成を送信せず、日次結果を保存しない', () async {
    final database = _Database()..deletionPending = true;
    var requests = 0;
    final repository = LocalFeedbackRepository(
      remote: _Remote(() async {
        requests++;
        return _feedback(DateTime.utc(2027, 1, 2), 'unused');
      }),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
    );

    await expectLater(
      _submit(repository, 'session'),
      throwsA(FeedbackFailure.unavailable),
    );
    expect(requests, 0);
    expect(database.rows, isEmpty);
  });

  test('生成待ち中に別接続で世代が変わったとき、結果を保存しない', () async {
    final database = _Database();
    final now = DateTime.utc(2027, 1, 2);
    final repository = LocalFeedbackRepository(
      remote: _Remote(() async {
        database.persistentGeneration++;
        return _feedback(now, 'stale');
      }),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
      clock: () => now,
    );

    await expectLater(
      _submit(repository, 'session'),
      throwsA(FeedbackFailure.unavailable),
    );
    expect(database.rows, isEmpty);
  });

  test('別接続で削除済みの会話をキャッシュが保持していても生成を送信しない', () async {
    final database = _Database();
    when(
      () => database.verifyFeedbackSources(any(), any()),
    ).thenThrow(StateError('feedback_source_unavailable'));
    final now = DateTime.utc(2027, 1, 2);
    const id = '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570';
    final conversation = ChatConversation(
      id: id,
      learningLanguage: LearningLanguage.en,
      voiceType: ChatVoiceType.female,
      conversationMode: ConversationMode.daily,
      createdAt: now,
      updatedAt: now,
      messages: [
        for (var index = 0; index < 3; index++)
          ChatMessage(
            id: 'm$index',
            role: ChatMessageRole.user,
            text: 'I enjoyed the evening concert with my friends.',
            createdAt: now,
            status: ChatMessageStatus.sent,
          ),
      ],
    );
    final sessions = _Sessions();
    when(() => sessions.findConversation(id)).thenReturn(conversation);
    when(sessions.getConversations).thenReturn([conversation]);
    var requests = 0;
    final repository = LocalFeedbackRepository(
      remote: _Remote(() async {
        requests++;
        return _feedback(now, 'unused');
      }),
      database: database,
      sessions: sessions,
      occupationLearning: null,
    );

    await expectLater(
      repository.generate(id),
      throwsA(FeedbackFailure.unavailable),
    );
    await expectLater(
      repository.generateChatForDay(
        date: now,
        startAt: now.subtract(const Duration(hours: 1)),
        endAt: now.add(const Duration(hours: 1)),
      ),
      throwsA(FeedbackFailure.unavailable),
    );
    expect(requests, 0);
  });

  test('通話を追加しても最古生成日から90日ちょうどで集約全体を隠して削除する', () async {
    final first = DateTime.utc(2026, 10, 1);
    var now = first;
    final database = _Database();
    final repository = LocalFeedbackRepository(
      remote: _Remote(() async => _feedback(now, 'synthetic')),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
      clock: () => now,
    );
    await _submit(repository, 'older');
    now = first.add(const Duration(days: 90, milliseconds: -1));

    final aggregate = await _submit(repository, 'newer');

    expect(aggregate.createdAt, first);
    expect(database.rows.single.createdAt, first.millisecondsSinceEpoch);
    expect(await repository.loadMonth(DateTime(2026, 10)), isNotEmpty);
    now = now.add(const Duration(milliseconds: 1));
    expect(await repository.loadMonth(DateTime(2026, 10)), isEmpty);
    await DailyFeedbackRetention(database).deleteExpired(now);
    expect(database.rows, isEmpty);
  });

  test('旧形式の最新日で保存された集約も最古セッションで判定し物理削除を補正する', () async {
    var now = DateTime.utc(2027, 1, 2);
    final oldest = now.subtract(const Duration(days: 90, milliseconds: -1));
    final database = _Database()..rows.add(_legacyRow(oldest, now));
    final repository = LocalFeedbackRepository(
      remote: _Remote(() async => _feedback(now, 'unused')),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
      clock: () => now,
    );
    expect(await repository.loadMonth(DateTime(2026, 10)), isNotEmpty);

    now = now.add(const Duration(milliseconds: 1));

    expect(await repository.loadMonth(DateTime(2026, 10)), isEmpty);
    expect(database.rows, hasLength(1));
    await DailyFeedbackRetention(database).deleteExpired(now);
    expect(database.repairs, 1);
    expect(database.rows, isEmpty);
  });

  test('セッション内の日時より古い既存行の保持起算日も保存時に維持する', () async {
    final now = DateTime.utc(2027, 1, 2);
    final oldest = now.subtract(const Duration(days: 30));
    final database = _Database()
      ..rows.add(
        _legacyRow(
          now.subtract(const Duration(days: 10)),
          now,
        ).copyWith(createdAt: oldest.millisecondsSinceEpoch),
      );
    final repository = LocalFeedbackRepository(
      remote: _Remote(() async => _feedback(now, 'fresh')),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
      clock: () => now,
    );

    await _submit(repository, 'fresh-session');

    expect(database.rows.single.createdAt, oldest.millisecondsSinceEpoch);
  });

  for (final anchorSource in ['sessions', 'feedback']) {
    test('保存・削除競合で$anchorSource由来の最古起算日を保ちCAS不一致でも同じバッチで削除する', () async {
      final oldest = DateTime.utc(2026, 10, 1);
      var now = oldest.add(const Duration(days: 90, milliseconds: -1));
      final database = _Database();
      var previous = _legacyRow(
        anchorSource == 'sessions'
            ? oldest
            : oldest.add(const Duration(days: 1)),
        now,
      );
      if (anchorSource == 'feedback') {
        final value = jsonDecode(previous.json) as Map<String, Object?>;
        value['feedback'] = _stored(oldest);
        previous = previous.copyWith(json: jsonEncode(value));
      }
      database.rows.add(previous);
      final saveStarted = Completer<void>();
      final allowSave = Completer<void>();
      final tightenStarted = Completer<void>();
      final allowTighten = Completer<void>();
      database.beforeSave = () async {
        saveStarted.complete();
        await allowSave.future;
      };
      database.beforeTighten = () async {
        tightenStarted.complete();
        await allowTighten.future;
      };
      final repository = LocalFeedbackRepository(
        remote: _Remote(() async => _feedback(now, 'fresh')),
        database: database,
        sessions: _Sessions(),
        occupationLearning: null,
        clock: () => now,
      );

      final generating = expectLater(
        _submit(repository, 'fresh-session'),
        throwsA(FeedbackFailure.unavailable),
      );
      await saveStarted.future;
      now = now.add(const Duration(milliseconds: 1));
      final deleting = DailyFeedbackRetention(database).deleteExpired(now);
      await tightenStarted.future;
      allowSave.complete();
      try {
        await generating;
        expect(database.rows.single.createdAt, oldest.millisecondsSinceEpoch);
      } finally {
        allowTighten.complete();
        await deleting;
      }

      expect(database.repairs, 0);
      expect(database.rows, isEmpty);
    });
  }

  test('生成待ち中に旧集約が90日に達したとき、旧説明を新しい結果へ持ち越さない', () async {
    final oldest = DateTime.utc(2026, 10, 1);
    var now = oldest.add(const Duration(days: 90, milliseconds: -1));
    final database = _Database()..rows.add(_legacyRow(oldest, now));
    final repository = LocalFeedbackRepository(
      remote: _Remote(() async {
        now = now.add(const Duration(milliseconds: 1));
        return _feedback(now, 'fresh');
      }),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
      clock: () => now,
    );

    final result = await _submit(repository, 'fresh-session');

    final stored =
        jsonDecode(database.rows.single.json) as Map<String, Object?>;
    expect((stored['sessions'] as Map<String, Object?>).keys, [
      'fresh-session',
    ]);
    expect(result.reasons[FeedbackAxis.clarity], 'fresh');
    expect(result.createdAt, now);
    expect(await repository.loadMonth(DateTime(2026, 10)), isNotEmpty);
  });

  test('起算不能な通話行は検出時に削除する', () async {
    final now = DateTime.utc(2027, 1, 2);
    final database = _Database();
    final repository = LocalFeedbackRepository(
      remote: _Remote(() async => _feedback(now, 'unused')),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
      clock: () => now,
    );

    for (final sessions in <Object?>[
      null,
      <String, Object?>{},
      for (final createdAt in <Object?>[
        'invalid',
        null,
        0,
        now.add(const Duration(milliseconds: 1)).millisecondsSinceEpoch,
      ])
        {
          'unknown': {'createdAt': createdAt},
          'valid': _stored(now),
        },
    ]) {
      database.rows
        ..clear()
        ..add(
          DailyFeedbackRow(
            date: '2026-10-01',
            kind: 'call',
            createdAt: now.millisecondsSinceEpoch,
            json: jsonEncode({'sessions': sessions, 'feedback': _stored(now)}),
          ),
        );
      expect(await repository.loadMonth(DateTime(2026, 10)), isEmpty);
      await DailyFeedbackRetention(database).deleteExpired(now);
      expect(database.rows, isEmpty);
      expect(database.repairs, 0);
    }
    for (final createdAt in [
      now.subtract(const Duration(days: 180)),
      now.add(const Duration(days: 365)),
    ]) {
      database.rows
        ..clear()
        ..add(
          DailyFeedbackRow(
            date: '2026-10-01',
            kind: 'call',
            json: '{invalid-json',
            createdAt: createdAt.millisecondsSinceEpoch,
          ),
        );
      expect(await repository.loadMonth(DateTime(2026, 10)), isEmpty);
      await DailyFeedbackRetention(database).deleteExpired(now);
      expect(database.rows, isEmpty);
      expect(database.repairs, 0);
    }
  });

  test('新しく受け取った結果自体が期限切れ・未来なら保存も返却もしない', () async {
    final now = DateTime.utc(2027, 1, 2);
    for (final createdAt in [
      now.subtract(const Duration(days: 90)),
      now.add(const Duration(milliseconds: 1)),
    ]) {
      final database = _Database();
      final repository = LocalFeedbackRepository(
        remote: _Remote(() async => _feedback(createdAt, 'invalid-date')),
        database: database,
        sessions: _Sessions(),
        occupationLearning: null,
        clock: () => now,
      );

      await expectLater(
        _submit(repository, 'invalid-result'),
        throwsA(FeedbackFailure.unavailable),
      );
      expect(database.rows, isEmpty);
    }
  });
}
