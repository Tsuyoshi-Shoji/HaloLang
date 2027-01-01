import 'dart:convert';

import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/storage/local_data_retention.dart';

/// 日次振り返りは生成から90日に達したら削除する。
const dailyFeedbackRetention = Duration(days: 90);

/// 集約を更新しても、含まれる古い説明の保持期限を延長しない。
int? dailyFeedbackRetentionStart(DailyFeedbackRow row, DateTime now) {
  if (row.kind != 'chat' && row.kind != 'call') return null;
  final dates = <int>[row.createdAt];
  try {
    final value = jsonDecode(row.json);
    if (value is! Map<String, Object?>) return null;
    if (row.kind == 'chat') {
      if (value['createdAt'] is! int) return null;
      dates.add(value['createdAt'] as int);
    } else {
      final feedback = value['feedback'];
      if (feedback is! Map<String, Object?> || feedback['createdAt'] is! int) {
        return null;
      }
      dates.add(feedback['createdAt'] as int);
      final sessions = value['sessions'];
      if (sessions is! Map<String, Object?> || sessions.isEmpty) return null;
      for (final session in sessions.values) {
        if (session is! Map<String, Object?> || session['createdAt'] is! int) {
          return null;
        }
        dates.add(session['createdAt'] as int);
      }
    }
  } on FormatException {
    return null;
  }
  if (dates.any((date) => date <= 0 || date > now.millisecondsSinceEpoch)) {
    return null;
  }
  return dates.reduce((first, second) => first < second ? first : second);
}

class DailyFeedbackRetention implements ExpiringLocalData {
  const DailyFeedbackRetention(this._database);

  final ConversationDatabase _database;

  @override
  Future<void> deleteExpired(DateTime now) async {
    final utcNow = now.toUtc();
    final rows = await _database.loadDailyFeedbacksForRetention();
    final verifiedCallDates = <String>{};
    final verifiedChatDates = <String>{};
    for (final row in rows) {
      final oldest = dailyFeedbackRetentionStart(row, utcNow);
      if (oldest == null) {
        if (await _database.deleteDailyFeedbackIfUnchanged(row) != 1) {
          throw StateError('daily_feedback_changed_during_retention');
        }

        continue;
      }
      if (row.kind == 'chat') verifiedChatDates.add(row.date);
      if (row.kind == 'call') verifiedCallDates.add(row.date);
      if (oldest < row.createdAt) {
        await _database.tightenDailyFeedbackRetentionStart(row, oldest);
      }
    }
    await _database.deleteDailyFeedbacksCreatedOnOrBefore(
      utcNow.subtract(dailyFeedbackRetention),
      verifiedCallDates: verifiedCallDates,
      verifiedChatDates: verifiedChatDates,
    );
  }
}

class IndividualHistoryDeletionRetry implements ExpiringLocalData {
  const IndividualHistoryDeletionRetry(this._database);

  final ConversationDatabase _database;

  @override
  Future<void> deleteExpired(DateTime now) =>
      _database.resumeIndividualHistoryDeletions();
}
