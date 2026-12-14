import 'package:dio/dio.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';

class DioFeedbackRepository implements FeedbackRepository {
  const DioFeedbackRepository(this._api);

  final ApiClient _api;
  static final _id = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    caseSensitive: false,
  );

  @override
  Future<ConversationFeedback?> load(String conversationId) async {
    final response = await _request('GET', conversationId);
    if (response case {'feedback': null}) return null;
    return _decode(response);
  }

  @override
  Future<ConversationFeedback> generate(String conversationId) async =>
      _decode(await _request('POST', conversationId));

  @override
  Future<void> delete(String conversationId) async {
    await _request('DELETE', conversationId);
  }

  @override
  Future<Map<DateTime, DailyFeedback>> loadMonth(DateTime month) async {
    final monthKey =
        '${month.year.toString().padLeft(4, '0')}-'
        '${month.month.toString().padLeft(2, '0')}';
    final response = await _dailyRequest(
      'GET',
      '/v1/feedback/daily',
      query: {'month': monthKey},
    );
    if (response case {'entries': final List<Object?> entries}) {
      final result = <DateTime, DailyFeedback>{};
      for (final entry in entries) {
        final item = _decodeDaily(entry);
        result[item.date] = item;
      }
      return result;
    }
    throw FeedbackFailure.unavailable;
  }

  @override
  Future<ConversationFeedback> generateChatForDay({
    required DateTime date,
    required DateTime startAt,
    required DateTime endAt,
  }) async => _decode(
    await _dailyRequest(
      'POST',
      '/v1/feedback/daily/chat',
      data: {
        'date': _dateKey(date),
        'startAt': startAt.toUtc().millisecondsSinceEpoch,
        'endAt': endAt.toUtc().millisecondsSinceEpoch,
        'confirmation': 'GENERATE_DAILY_FEEDBACK',
      },
    ),
  );

  @override
  Future<ConversationFeedback> submitCallForDay({
    required DateTime date,
    required String sessionId,
    required LearningLanguage learningLanguage,
    required ConversationMode conversationMode,
    required List<String> messages,
  }) async => _decode(
    await _dailyRequest(
      'POST',
      '/v1/feedback/daily/call',
      data: {
        'date': _dateKey(date),
        'sessionId': sessionId,
        'confirmation': 'CALL_FEEDBACK',
        'language': switch (learningLanguage) {
          LearningLanguage.ja => 'ja',
          LearningLanguage.en => 'en',
          LearningLanguage.zh => 'zh-Hans',
          LearningLanguage.ko => 'ko',
        },
        'mode': conversationMode.name,
        'messages': messages,
      },
    ),
  );

  @override
  Future<void> deleteDaily(DateTime date, DailyFeedbackKind kind) async {
    await _dailyRequest(
      'DELETE',
      '/v1/feedback/daily/${_dateKey(date)}/${kind.name}',
    );
  }

  Future<Object?> _request(String method, String id) async {
    if (!_id.hasMatch(id)) throw FeedbackFailure.unavailable;
    try {
      final response = await _api.request(
        method,
        '/v1/feedback/$id',
        data: method == 'POST' ? {'confirmation': 'GENERATE_FEEDBACK'} : null,
      );
      if (response.statusCode == (method == 'DELETE' ? 204 : 200)) {
        return response.data;
      }
      if (response.data case {'error': {'code': 'INSUFFICIENT_MATERIAL'}}) {
        throw FeedbackFailure.insufficientMaterial;
      }
      throw switch (response.statusCode) {
        403 when method == 'POST' => FeedbackFailure.planRequired,
        409 => FeedbackFailure.conflict,
        422 => FeedbackFailure.safetyBlocked,
        429 => FeedbackFailure.rateLimited,
        _ => FeedbackFailure.unavailable,
      };
    } on DioException {
      throw FeedbackFailure.unavailable;
    } on ApiAuthFailure {
      throw FeedbackFailure.unavailable;
    }
  }

  Future<Object?> _dailyRequest(
    String method,
    String path, {
    Map<String, String>? query,
    Object? data,
  }) async {
    try {
      final response = await _api.request(
        method,
        path,
        query: query,
        data: data,
      );
      final successStatus = method == 'DELETE' ? 204 : 200;
      if (response.statusCode == successStatus) return response.data;
      if (response.data case {'error': {'code': 'INSUFFICIENT_MATERIAL'}}) {
        throw FeedbackFailure.insufficientMaterial;
      }
      throw switch (response.statusCode) {
        403 => FeedbackFailure.planRequired,
        409 => FeedbackFailure.conflict,
        422 => FeedbackFailure.safetyBlocked,
        429 => FeedbackFailure.rateLimited,
        _ => FeedbackFailure.unavailable,
      };
    } on DioException {
      throw FeedbackFailure.unavailable;
    } on ApiAuthFailure {
      throw FeedbackFailure.unavailable;
    }
  }

  DailyFeedback _decodeDaily(Object? data) {
    if (data case {'date': final String date}) {
      final match = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch(date);
      if (match == null) throw FeedbackFailure.unavailable;
      final year = int.tryParse(match.group(1) ?? '');
      final month = int.tryParse(match.group(2) ?? '');
      final day = int.tryParse(match.group(3) ?? '');
      if (year == null || month == null || day == null) {
        throw FeedbackFailure.unavailable;
      }
      final parsedDate = DateTime(year, month, day);
      if (_dateKey(parsedDate) != date) throw FeedbackFailure.unavailable;
      return DailyFeedback(
        date: parsedDate,
        chat: switch (data) {
          {'chat': final Object? feedback} =>
            feedback == null ? null : _decode({'feedback': feedback}),
          _ => null,
        },
        call: switch (data) {
          {'call': final Object? feedback} =>
            feedback == null ? null : _decode({'feedback': feedback}),
          _ => null,
        },
      );
    }
    throw FeedbackFailure.unavailable;
  }

  String _dateKey(DateTime date) =>
      '${date.year.toString().padLeft(4, '0')}-'
      '${date.month.toString().padLeft(2, '0')}-'
      '${date.day.toString().padLeft(2, '0')}';

  ConversationFeedback _decode(Object? data) {
    if (data case {
      'feedback': {
        'createdAt': final int createdAt,
        'scores': final Map<String, Object?> scores,
        'hints': final List<Object?> hints,
      },
    }) {
      final parsedScores = <FeedbackAxis, int?>{};
      for (final axis in FeedbackAxis.values) {
        final score = scores[axis.name];
        if (!scores.containsKey(axis.name) ||
            (score != null && (score is! int || score < 1 || score > 5))) {
          throw FeedbackFailure.unavailable;
        }
        parsedScores[axis] = score as int?;
      }
      final parsedHints = <FeedbackHint>[];
      for (final hint in hints) {
        final match = FeedbackHint.values
            .where((item) => item.name == hint)
            .firstOrNull;
        if (match == null || parsedHints.contains(match)) {
          throw FeedbackFailure.unavailable;
        }
        parsedHints.add(match);
      }
      if (parsedHints.length > 2 ||
          createdAt <= 0 ||
          parsedScores.values.every((score) => score == null)) {
        throw FeedbackFailure.unavailable;
      }
      return ConversationFeedback(
        scores: parsedScores,
        hints: parsedHints,
        createdAt: DateTime.fromMillisecondsSinceEpoch(createdAt, isUtc: true),
      );
    }
    throw FeedbackFailure.unavailable;
  }
}
