import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/storage/daily_feedback_retention.dart';
import 'package:mocktail/mocktail.dart';

class _Database extends Mock implements ConversationDatabase {}

void main() {
  setUpAll(() {
    registerFallbackValue(DateTime.utc(2020));
    registerFallbackValue(<String>{});
    registerFallbackValue(
      const DailyFeedbackRow(date: '', kind: '', json: '', createdAt: 0),
    );
  });

  test('期限削除が失敗したとき、失敗を伝えて同じ期限で再試行できる', () async {
    final database = _Database();
    when(database.loadDailyFeedbacksForRetention).thenAnswer((_) async => []);
    final now = DateTime.utc(2027, 1, 2);
    final cutoff = now.subtract(const Duration(days: 90));
    var attempts = 0;
    when(
      () => database.deleteDailyFeedbacksCreatedOnOrBefore(
        any(),
        verifiedCallDates: const {},
        verifiedChatDates: const {},
      ),
    ).thenAnswer((_) async {
      if (attempts++ == 0) throw StateError('storage_failed');
    });
    final retention = DailyFeedbackRetention(database);

    await expectLater(retention.deleteExpired(now), throwsStateError);
    await retention.deleteExpired(now);

    verify(
      () => database.deleteDailyFeedbacksCreatedOnOrBefore(
        cutoff,
        verifiedCallDates: const {},
        verifiedChatDates: const {},
      ),
    ).called(2);
  });

  test('不正な日時と未知の種類だけを消去し正常な行の期限削除を続行する', () async {
    final database = _Database();
    final now = DateTime.utc(2027, 1, 2);
    final cutoff = now.subtract(const Duration(days: 90));
    DailyFeedbackRow chat(String date, DateTime createdAt) => DailyFeedbackRow(
      date: date,
      kind: 'chat',
      json: jsonEncode({'createdAt': createdAt.millisecondsSinceEpoch}),
      createdAt: createdAt.millisecondsSinceEpoch,
    );
    final stored = {
      'createdAt': cutoff.millisecondsSinceEpoch,
      'scores': <String, Object?>{},
      'hints': <String>[],
    };
    final rows = [
      chat('2026-10-01', now.add(const Duration(milliseconds: 1))),
      chat('2026-10-02', DateTime.fromMillisecondsSinceEpoch(0, isUtc: true)),
      chat('2026-10-03', DateTime.fromMillisecondsSinceEpoch(-1, isUtc: true)),
      chat('2026-10-04', cutoff),
      chat('2026-10-05', cutoff.add(const Duration(milliseconds: 1))),
      DailyFeedbackRow(
        date: '2026-10-06',
        kind: 'chat',
        json: jsonEncode({
          'createdAt': now
              .add(const Duration(milliseconds: 1))
              .millisecondsSinceEpoch,
        }),
        createdAt: cutoff.millisecondsSinceEpoch,
      ),
      DailyFeedbackRow(
        date: '2026-10-07',
        kind: 'chat',
        json: '{}',
        createdAt: cutoff.millisecondsSinceEpoch,
      ),
      DailyFeedbackRow(
        date: '2026-10-04',
        kind: 'unknown',
        json: '{}',
        createdAt: cutoff.millisecondsSinceEpoch,
      ),
      DailyFeedbackRow(
        date: '2026-10-01',
        kind: 'call',
        json: jsonEncode({
          'sessions': {'synthetic': stored},
          'feedback': stored,
        }),
        createdAt: cutoff.millisecondsSinceEpoch,
      ),
    ];
    when(
      database.loadDailyFeedbacksForRetention,
    ).thenAnswer((_) async => [...rows]);
    when(() => database.deleteDailyFeedbackIfUnchanged(any())).thenAnswer((
      invocation,
    ) async {
      final row = invocation.positionalArguments[0] as DailyFeedbackRow;
      return rows.remove(row) ? 1 : 0;
    });
    when(
      () => database.deleteDailyFeedbacksCreatedOnOrBefore(
        any(),
        verifiedCallDates: any(named: 'verifiedCallDates'),
        verifiedChatDates: any(named: 'verifiedChatDates'),
      ),
    ).thenAnswer((invocation) async {
      final threshold = invocation.positionalArguments[0] as DateTime;
      final calls =
          invocation.namedArguments[#verifiedCallDates] as Set<String>;
      final chats =
          invocation.namedArguments[#verifiedChatDates] as Set<String>;
      expect(calls, {'2026-10-01'});
      expect(chats, {'2026-10-04', '2026-10-05'});
      rows.removeWhere(
        (row) =>
            row.createdAt <= threshold.millisecondsSinceEpoch &&
            ((row.kind == 'call' && calls.contains(row.date)) ||
                (row.kind == 'chat' && chats.contains(row.date))),
      );
    });

    await DailyFeedbackRetention(database).deleteExpired(now);

    expect(rows.map((row) => '${row.date}:${row.kind}'), ['2026-10-05:chat']);
  });

  test('不正行が読取後に更新されたとき、削除せず失敗として再試行する', () async {
    final database = _Database();
    const row = DailyFeedbackRow(
      date: '2027-01-02',
      kind: 'unknown',
      json: '{}',
      createdAt: 1,
    );
    when(
      database.loadDailyFeedbacksForRetention,
    ).thenAnswer((_) async => [row]);
    when(
      () => database.deleteDailyFeedbackIfUnchanged(row),
    ).thenAnswer((_) async => 0);

    await expectLater(
      DailyFeedbackRetention(database).deleteExpired(DateTime.utc(2027, 1, 2)),
      throwsStateError,
    );
  });
}
