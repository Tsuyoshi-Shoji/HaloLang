import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/feedback/data/dio_feedback_repository.dart';
import 'package:halolang/features/feedback/data/local_feedback_repository.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:mocktail/mocktail.dart';

class _Database extends Mock implements ConversationDatabase {}

class _Remote extends Mock implements DioFeedbackRepository {}

class _Sessions extends Mock implements ChatSessionRepository {}

void main() {
  setUpAll(() {
    registerFallbackValue(
      const DailyFeedbackRow(date: '', kind: '', json: '', createdAt: 0),
    );
  });

  test('物理削除が未完でも、生成から90日・未来・不正な日時の日次結果を表示しない', () async {
    var now = DateTime.utc(2027, 1, 2);
    final cutoff = now.subtract(const Duration(days: 90));
    final database = _Database();
    when(() => database.historyGeneration).thenReturn(0);
    when(
      () => database.deleteDailyFeedbackIfUnchanged(any()),
    ).thenAnswer((_) async => 1);
    DailyFeedbackRow row(String date, DateTime createdAt) => DailyFeedbackRow(
      date: date,
      kind: 'chat',
      json: jsonEncode({
        'createdAt': createdAt.millisecondsSinceEpoch,
        'scores': <String, Object?>{},
        'hints': <String>[],
      }),
      createdAt: createdAt.millisecondsSinceEpoch,
    );
    when(() => database.loadDailyFeedbacks('2026-10')).thenAnswer(
      (_) async => [
        row('2026-10-01', cutoff.subtract(const Duration(milliseconds: 1))),
        row('2026-10-02', cutoff),
        row('2026-10-03', cutoff.add(const Duration(milliseconds: 1))),
        row('2026-10-04', now.add(const Duration(milliseconds: 1))),
        row('2026-10-05', DateTime.fromMillisecondsSinceEpoch(0, isUtc: true)),
      ],
    );
    final repository = LocalFeedbackRepository(
      remote: _Remote(),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
      clock: () => now,
    );

    expect((await repository.loadMonth(DateTime(2026, 10))).keys, [
      DateTime(2026, 10, 3),
    ]);
    now = now.add(const Duration(milliseconds: 1));
    final reloaded = await repository.loadMonth(DateTime(2026, 10));
    expect(reloaded.containsKey(DateTime(2026, 10, 3)), isFalse);
  });

  test('不正な日次結果の削除に失敗したとき、表示せず利用不可を返す', () async {
    final database = _Database();
    const invalid = DailyFeedbackRow(
      date: '2026-10-01',
      kind: 'unknown',
      json: '{}',
      createdAt: 1,
    );
    when(() => database.historyGeneration).thenReturn(0);
    when(
      () => database.loadDailyFeedbacks('2026-10'),
    ).thenAnswer((_) async => [invalid]);
    when(
      () => database.deleteDailyFeedbackIfUnchanged(invalid),
    ).thenThrow(StateError('storage_failed'));
    final repository = LocalFeedbackRepository(
      remote: _Remote(),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
    );

    await expectLater(
      repository.loadMonth(DateTime(2026, 10)),
      throwsA(FeedbackFailure.unavailable),
    );
  });

  test('日次結果の読込が失敗したとき、空の成功にせず利用不可を返す', () async {
    final database = _Database();
    when(() => database.historyGeneration).thenReturn(0);
    when(
      () => database.loadDailyFeedbacks(any()),
    ).thenThrow(StateError('storage_failed'));
    final repository = LocalFeedbackRepository(
      remote: _Remote(),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
    );

    await expectLater(
      repository.loadMonth(DateTime(2026, 10)),
      throwsA(FeedbackFailure.unavailable),
    );
  });

  test('全履歴削除中に日次読込が完了しても古い結果を表示しない', () async {
    final database = _Database();
    var generation = 0;
    final pending = Completer<List<DailyFeedbackRow>>();
    when(() => database.historyGeneration).thenAnswer((_) => generation);
    when(
      () => database.loadDailyFeedbacks(any()),
    ).thenAnswer((_) => pending.future);
    final repository = LocalFeedbackRepository(
      remote: _Remote(),
      database: database,
      sessions: _Sessions(),
      occupationLearning: null,
    );

    final loading = repository.loadMonth(DateTime(2026, 12));
    generation++;
    pending.complete([
      const DailyFeedbackRow(
        date: '2026-12-15',
        kind: 'chat',
        json: 'invalid-before-deletion',
        createdAt: 1,
      ),
    ]);

    expect(await loading, isEmpty);
  });
}
