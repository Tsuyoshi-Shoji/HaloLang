import 'dart:convert';

import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/storage/daily_feedback_retention.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/feedback/data/dio_feedback_repository.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';

class LocalFeedbackRepository
    implements FeedbackRepository, DailyFeedbackInvalidation {
  LocalFeedbackRepository({
    required this._remote,
    required this._database,
    required this._sessions,
    required this._occupationLearning,
    this.clock,
  });

  final DioFeedbackRepository _remote;
  final ConversationDatabase _database;
  final ChatSessionRepository _sessions;
  final OccupationLearningRepository? _occupationLearning;
  final DateTime Function()? clock;

  @override
  Stream<void> get dailyFeedbackInvalidations => _database.historyInvalidations;
  static final _id = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    caseSensitive: false,
  );
  static final _sessionId = RegExp(r'^[A-Za-z0-9_-]{1,64}$');

  @override
  Future<ConversationFeedback?> load(String conversationId) async {
    if (!_id.hasMatch(conversationId)) throw FeedbackFailure.unavailable;
    try {
      final generation = _database.historyGeneration;
      final stored = await _database.loadConversationFeedback(conversationId);
      if (generation != _database.historyGeneration) {
        throw StateError('history_deleted_during_feedback_load');
      }
      return stored == null ? null : _decodeFeedback(jsonDecode(stored));
    } on Object {
      AppLogger.warning('conversation_feedback_load_failed');
      throw FeedbackFailure.unavailable;
    }
  }

  @override
  Future<ConversationFeedback> generate(String conversationId) async {
    if (!_id.hasMatch(conversationId)) throw FeedbackFailure.unavailable;
    final generation = _database.historyGeneration;
    final conversation = _sessions.findConversation(conversationId);
    if (conversation == null) throw FeedbackFailure.unavailable;
    final messages = _userMessages(conversation);
    final persistentGeneration = await _captureFeedbackGeneration(generation, [
      conversationId,
    ]);
    final result = await _remote.generateFromMessages(
      path: '/v1/feedback/generate',
      learningLanguage: conversation.learningLanguage,
      conversationMode: conversation.conversationMode,
      messages: messages,
    );
    try {
      await _database.saveConversationFeedback(
        conversationId,
        jsonEncode(_encodeFeedback(result)),
        result.createdAt,
        expectedHistoryGeneration: generation,
        expectedPersistentGeneration: persistentGeneration,
      );
      await _ensureFeedbackGeneration(persistentGeneration);
      if (generation != _database.historyGeneration) {
        throw StateError('history_deleted_during_feedback_generation');
      }
    } on Object {
      AppLogger.warning('conversation_feedback_save_failed');
      throw FeedbackFailure.unavailable;
    }
    final scenario = conversation.scenario;
    if (scenario != null) {
      try {
        await _occupationLearning?.recordFeedbackHints(
          learningLanguage: conversation.learningLanguage,
          occupation: scenario.occupation,
          hints: result.hints,
        );
      } on Object {
        AppLogger.warning('learning_record_update_failed');
      }
    }
    try {
      await _ensureFeedbackGeneration(persistentGeneration);
      if (generation != _database.historyGeneration) {
        throw StateError('history_deleted_during_feedback_generation');
      }
    } on Object {
      throw FeedbackFailure.unavailable;
    }
    return result;
  }

  @override
  Future<void> delete(String conversationId) async {
    if (!_id.hasMatch(conversationId)) throw FeedbackFailure.unavailable;
    try {
      await _database.deleteConversationFeedback(conversationId);
    } on Object {
      AppLogger.warning('conversation_feedback_delete_failed');
      throw FeedbackFailure.unavailable;
    }
  }

  @override
  Future<Map<DateTime, DailyFeedback>> loadMonth(DateTime month) async {
    final monthKey =
        '${month.year.toString().padLeft(4, '0')}-'
        '${month.month.toString().padLeft(2, '0')}';
    try {
      final rows = await _loadRetainedDailyRows(monthKey);
      final result = <DateTime, DailyFeedback>{};
      for (final row in rows) {
        final date = _parseDate(row.date);
        final current = result[date] ?? DailyFeedback(date: date);
        final value = jsonDecode(row.json);
        result[date] = switch (row.kind) {
          'chat' => DailyFeedback(
            date: date,
            chat: _decodeFeedback(value),
            call: current.call,
          ),
          'call' => DailyFeedback(
            date: date,
            chat: current.chat,
            call: _decodeCallEnvelope(value),
          ),
          _ => throw const FormatException('Unknown feedback kind.'),
        };
      }
      return result;
    } on Object {
      AppLogger.warning('daily_feedback_load_failed');
      throw FeedbackFailure.unavailable;
    }
  }

  @override
  Future<ConversationFeedback> generateChatForDay({
    required DateTime date,
    required DateTime startAt,
    required DateTime endAt,
  }) async {
    final historyGeneration = _database.historyGeneration;
    final samples =
        _sessions
            .getConversations()
            .expand(
              (conversation) => [
                for (final message in conversation.messages)
                  if (message.role == ChatMessageRole.user &&
                      message.status == ChatMessageStatus.sent &&
                      !message.createdAt.isBefore(startAt) &&
                      message.createdAt.isBefore(endAt) &&
                      message.text.trim().isNotEmpty)
                    (conversation: conversation, message: message),
              ],
            )
            .toList()
          ..sort(
            (first, second) =>
                first.message.createdAt.compareTo(second.message.createdAt),
          );
    if (samples.isEmpty) throw FeedbackFailure.insufficientMaterial;
    final language = samples.first.conversation.learningLanguage;
    final sameLanguage = samples
        .where((sample) => sample.conversation.learningLanguage == language)
        .toList();
    final messages = _boundedMessages(
      sameLanguage.map((sample) => sample.message.text),
    );
    final mode =
        sameLanguage.any(
          (sample) =>
              sample.conversation.conversationMode == ConversationMode.business,
        )
        ? ConversationMode.business
        : ConversationMode.daily;
    final persistentGeneration = await _captureFeedbackGeneration(
      historyGeneration,
      sameLanguage.map((sample) => sample.conversation.id),
    );
    final result = await _remote.generateFromMessages(
      path: '/v1/feedback/daily/chat',
      learningLanguage: language,
      conversationMode: mode,
      messages: messages,
      date: date,
    );
    try {
      await _database.saveDailyFeedback(
        _dateKey(date),
        'chat',
        jsonEncode(_encodeFeedback(result)),
        result.createdAt,
        expectedHistoryGeneration: historyGeneration,
        expectedPersistentGeneration: persistentGeneration,
      );
      await _ensureFeedbackGeneration(persistentGeneration);
      if (historyGeneration != _database.historyGeneration) {
        throw StateError('history_deleted_during_feedback_generation');
      }
    } on Object {
      AppLogger.warning('daily_feedback_save_failed');
      throw FeedbackFailure.unavailable;
    }
    return result;
  }

  @override
  Future<ConversationFeedback> submitCallForDay({
    required DateTime date,
    required String sessionId,
    required LearningLanguage learningLanguage,
    required ConversationMode conversationMode,
    required List<String> messages,
  }) async {
    if (!_sessionId.hasMatch(sessionId)) throw FeedbackFailure.unavailable;
    final historyGeneration = _database.historyGeneration;
    final persistentGeneration = await _captureFeedbackGeneration(
      historyGeneration,
      const [],
    );
    final ({Map<String, Object?> value, int retentionStartMs})? current;
    try {
      current = await _loadCallEnvelope(date);
    } on Object {
      throw FeedbackFailure.unavailable;
    }
    final sessions = current?.value['sessions'];
    if (sessions is Map<String, Object?> &&
        sessions.containsKey(sessionId) &&
        current!.retentionStartMs >
            (clock?.call() ?? DateTime.now())
                .toUtc()
                .subtract(dailyFeedbackRetention)
                .millisecondsSinceEpoch) {
      if (historyGeneration != _database.historyGeneration) {
        throw FeedbackFailure.unavailable;
      }
      try {
        await _ensureFeedbackGeneration(persistentGeneration);
      } on Object {
        throw FeedbackFailure.unavailable;
      }
      return _decodeFeedback(current.value['feedback']);
    }
    final result = await _remote.generateFromMessages(
      path: '/v1/feedback/daily/call',
      learningLanguage: learningLanguage,
      conversationMode: conversationMode,
      messages: _boundedMessages(messages),
      date: date,
      forCall: true,
    );
    final completedAt = (clock?.call() ?? DateTime.now()).toUtc();
    final cutoffMs = completedAt
        .subtract(dailyFeedbackRetention)
        .millisecondsSinceEpoch;
    if (result.createdAt.millisecondsSinceEpoch <= cutoffMs ||
        result.createdAt.isAfter(completedAt)) {
      throw FeedbackFailure.unavailable;
    }
    final retainedSessions =
        current != null && current.retentionStartMs > cutoffMs
        ? sessions
        : null;
    final entries = <String, Object?>{
      if (retainedSessions is Map<String, Object?>) ...retainedSessions,
      sessionId: _encodeFeedback(
        result,
        sessionIndex:
            (retainedSessions is Map<String, Object?>
                ? retainedSessions.length
                : 0) +
            1,
      ),
    };
    final aggregate = _aggregateCallFeedback(entries.values);
    // 本文の生成日時とは別に、既存行で確定した短い保持期限を引き継ぐ。
    final resultCreatedAtMs = result.createdAt.millisecondsSinceEpoch;
    final retentionStartMs =
        current != null &&
            retainedSessions is Map<String, Object?> &&
            current.retentionStartMs < resultCreatedAtMs
        ? current.retentionStartMs
        : resultCreatedAtMs;
    try {
      await _database.saveDailyFeedback(
        _dateKey(date),
        'call',
        jsonEncode({
          'sessions': entries,
          'feedback': _encodeFeedback(aggregate),
        }),
        DateTime.fromMillisecondsSinceEpoch(retentionStartMs, isUtc: true),
        expectedHistoryGeneration: historyGeneration,
        expectedPersistentGeneration: persistentGeneration,
      );
      await _ensureFeedbackGeneration(persistentGeneration);
      if (historyGeneration != _database.historyGeneration) {
        throw StateError('history_deleted_during_feedback_generation');
      }
    } on Object {
      AppLogger.warning('daily_feedback_save_failed');
      throw FeedbackFailure.unavailable;
    }
    if (retentionStartMs <=
        (clock?.call() ?? DateTime.now())
            .toUtc()
            .subtract(dailyFeedbackRetention)
            .millisecondsSinceEpoch) {
      throw FeedbackFailure.unavailable;
    }
    return aggregate;
  }

  Future<int> _captureFeedbackGeneration(
    int localGeneration,
    Iterable<String> conversationIds,
  ) async {
    try {
      final generation = await _database.readFeedbackGeneration();
      await _database.verifyFeedbackSources(generation, conversationIds);
      if (localGeneration != _database.historyGeneration) {
        throw StateError('history_deleted_during_feedback_generation');
      }
      return generation;
    } on Object {
      throw FeedbackFailure.unavailable;
    }
  }

  Future<void> _ensureFeedbackGeneration(int expectedGeneration) async {
    if (await _database.readFeedbackGeneration() != expectedGeneration) {
      throw StateError('history_deleted_during_feedback_generation');
    }
  }

  @override
  Future<void> deleteDaily(DateTime date, DailyFeedbackKind kind) async {
    try {
      await _database.deleteDailyFeedback(_dateKey(date), kind.name);
    } on Object {
      AppLogger.warning('daily_feedback_delete_failed');
      throw FeedbackFailure.unavailable;
    }
  }

  Future<({Map<String, Object?> value, int retentionStartMs})?>
  _loadCallEnvelope(DateTime date) async {
    final month = _dateKey(date).substring(0, 7);
    final rows = await _loadRetainedDailyRows(month);
    final row = rows
        .where((item) => item.date == _dateKey(date) && item.kind == 'call')
        .firstOrNull;
    if (row == null) return null;
    final value = jsonDecode(row.json);
    final now = (clock?.call() ?? DateTime.now()).toUtc();
    final oldest = dailyFeedbackRetentionStart(row, now);
    return value is Map<String, Object?> &&
            oldest != null &&
            oldest > now.subtract(dailyFeedbackRetention).millisecondsSinceEpoch
        ? (value: value, retentionStartMs: oldest)
        : null;
  }

  Future<List<DailyFeedbackRow>> _loadRetainedDailyRows(String month) async {
    final historyGeneration = _database.historyGeneration;
    final rows = await _database.loadDailyFeedbacks(month);
    if (historyGeneration != _database.historyGeneration) return const [];
    final now = (clock?.call() ?? DateTime.now()).toUtc();
    final cutoffMs = now
        .subtract(dailyFeedbackRetention)
        .millisecondsSinceEpoch;
    final retained = <DailyFeedbackRow>[];
    for (final row in rows) {
      final oldest = dailyFeedbackRetentionStart(row, now);
      if (oldest == null) {
        if (await _database.deleteDailyFeedbackIfUnchanged(row) != 1) {
          throw StateError('daily_feedback_changed_during_retention');
        }
      } else if (oldest > cutoffMs) {
        retained.add(row);
      }
    }
    if (historyGeneration != _database.historyGeneration) return const [];
    return retained;
  }

  List<String> _userMessages(ChatConversation conversation) => _boundedMessages(
    conversation.messages
        .where(
          (message) =>
              message.role == ChatMessageRole.user &&
              message.status == ChatMessageStatus.sent,
        )
        .map((message) => message.text),
  );

  List<String> _boundedMessages(Iterable<String> source) {
    final messages = source
        .map((message) => message.trim())
        .where((message) => message.isNotEmpty)
        .toList();
    while (messages.length > 120 ||
        messages.any((message) => message.runes.length > 4_000) ||
        messages.fold<int>(
              0,
              (total, message) => total + message.runes.length,
            ) >
            12_000) {
      if (messages.isEmpty) break;
      messages.removeAt(0);
    }
    if (messages.length < 3 ||
        RegExp(
              r'[\p{L}\p{N}]',
              unicode: true,
            ).allMatches(messages.join()).length <
            30) {
      throw FeedbackFailure.insufficientMaterial;
    }
    return messages;
  }

  ConversationFeedback _aggregateCallFeedback(Iterable<Object?> values) {
    final feedback = values.map(_decodeFeedback).toList();
    final scores = <FeedbackAxis, int?>{};
    for (final axis in FeedbackAxis.values) {
      final observed = feedback
          .map((item) => item.scores[axis])
          .whereType<int>()
          .toList();
      scores[axis] = observed.isEmpty
          ? null
          : (observed.reduce((sum, score) => sum + score) / observed.length)
                .round();
    }
    final counts = <FeedbackHint, int>{
      for (final hint in FeedbackHint.values)
        hint: feedback.where((item) => item.hints.contains(hint)).length,
    };
    final hints =
        FeedbackHint.values.where((hint) => counts[hint]! > 0).toList()
          ..sort((first, second) => counts[second]!.compareTo(counts[first]!));
    final reasons = <FeedbackAxis, String>{};
    final evidenceMessageIndices = <FeedbackAxis, List<FeedbackEvidence>>{};
    for (final axis in FeedbackAxis.values) {
      final axisReasons = feedback
          .map((item) => item.reasons[axis]?.trim())
          .whereType<String>()
          .where((reason) => reason.isNotEmpty)
          .toSet()
          .take(2)
          .toList();
      if (axisReasons.isNotEmpty) reasons[axis] = axisReasons.join(' ');
      evidenceMessageIndices[axis] = _combinedEvidence(
        feedback.expand(
          (item) => item.evidenceMessageIndices[axis] ?? const [],
        ),
      );
    }
    final latest = feedback.last;
    final oldestCreatedAt = feedback
        .map((item) => item.createdAt)
        .reduce((first, second) => first.isBefore(second) ? first : second);
    return ConversationFeedback(
      scores: scores,
      hints: hints.take(2).toList(),
      reasons: reasons,
      evidenceMessageIndices: evidenceMessageIndices,
      strength: latest.strength,
      strengthEvidenceMessageIndices: _combinedEvidence(
        latest.strengthEvidenceMessageIndices,
      ),
      nextStep: latest.nextStep,
      nextStepEvidenceMessageIndices: _combinedEvidence(
        latest.nextStepEvidenceMessageIndices,
      ),
      createdAt: oldestCreatedAt,
    );
  }

  List<FeedbackEvidence> _combinedEvidence(Iterable<FeedbackEvidence> source) {
    final distinct = <String, FeedbackEvidence>{};
    for (final evidence in source) {
      final key = '${evidence.sessionIndex}:${evidence.messageIndex}';
      distinct.putIfAbsent(key, () => evidence);
    }
    return distinct.values.take(3).toList();
  }

  ConversationFeedback _decodeCallEnvelope(Object? value) {
    if (value case {'feedback': final Object? feedback}) {
      return _decodeFeedback(feedback);
    }
    throw FeedbackFailure.unavailable;
  }

  ConversationFeedback _decodeFeedback(Object? value) {
    if (value case {
      'createdAt': final int createdAt,
      'scores': final Map<String, Object?> scores,
      'hints': final List<Object?> hints,
    }) {
      final parsedScores = <FeedbackAxis, int?>{};
      final parsedReasons = <FeedbackAxis, String>{};
      final parsedEvidence = <FeedbackAxis, List<FeedbackEvidence>>{};
      final rawReasons = value['reasons'];
      final rawEvidence = value['evidenceMessageIndices'];
      for (final axis in FeedbackAxis.values) {
        final score = scores[axis.name];
        if (score != null && (score is! int || score < 1 || score > 5)) {
          throw FeedbackFailure.unavailable;
        }
        parsedScores[axis] = score as int?;
        if (rawReasons is Map<String, Object?> &&
            rawReasons[axis.name] is String) {
          parsedReasons[axis] = rawReasons[axis.name] as String;
        }
        parsedEvidence[axis] = _decodeStoredEvidence(
          rawEvidence is Map<String, Object?> ? rawEvidence[axis.name] : null,
        );
      }
      final parsedHints = <FeedbackHint>[];
      for (final value in hints) {
        final hint = FeedbackHint.values
            .where((item) => item.name == value)
            .firstOrNull;
        if (hint == null || parsedHints.contains(hint)) {
          throw FeedbackFailure.unavailable;
        }
        parsedHints.add(hint);
      }
      return ConversationFeedback(
        scores: parsedScores,
        hints: parsedHints,
        reasons: parsedReasons,
        evidenceMessageIndices: parsedEvidence,
        strength: value['strength'] is String
            ? value['strength'] as String
            : null,
        strengthEvidenceMessageIndices: _decodeStoredEvidence(
          value['strengthEvidenceMessageIndices'],
        ),
        nextStep: value['nextStep'] is String
            ? value['nextStep'] as String
            : null,
        nextStepEvidenceMessageIndices: _decodeStoredEvidence(
          value['nextStepEvidenceMessageIndices'],
        ),
        createdAt: DateTime.fromMillisecondsSinceEpoch(createdAt, isUtc: true),
      );
    }
    throw FeedbackFailure.unavailable;
  }

  Map<String, Object?> _encodeFeedback(
    ConversationFeedback feedback, {
    int? sessionIndex,
  }) => {
    'createdAt': feedback.createdAt.toUtc().millisecondsSinceEpoch,
    'scores': {
      for (final axis in FeedbackAxis.values) axis.name: feedback.scores[axis],
    },
    'hints': feedback.hints.map((hint) => hint.name).toList(),
    'reasons': {
      for (final entry in feedback.reasons.entries) entry.key.name: entry.value,
    },
    'evidenceMessageIndices': {
      for (final entry in feedback.evidenceMessageIndices.entries)
        entry.key.name: _encodeEvidence(entry.value, sessionIndex),
    },
    if (feedback.strength != null) 'strength': feedback.strength,
    'strengthEvidenceMessageIndices': _encodeEvidence(
      feedback.strengthEvidenceMessageIndices,
      sessionIndex,
    ),
    if (feedback.nextStep != null) 'nextStep': feedback.nextStep,
    'nextStepEvidenceMessageIndices': _encodeEvidence(
      feedback.nextStepEvidenceMessageIndices,
      sessionIndex,
    ),
  };

  List<Map<String, Object?>> _encodeEvidence(
    List<FeedbackEvidence> evidence,
    int? sessionIndex,
  ) => [
    for (final item in evidence)
      {
        'messageIndex': item.messageIndex,
        'sessionIndex': item.sessionIndex ?? sessionIndex,
      },
  ];

  List<FeedbackEvidence> _decodeStoredEvidence(Object? value) {
    if (value == null) return const [];
    if (value is! List<Object?> || value.length > 3) {
      throw FeedbackFailure.unavailable;
    }
    final evidence = <FeedbackEvidence>[];
    for (final item in value) {
      if (item is! Map<String, Object?> ||
          item['messageIndex'] is! int ||
          (item['sessionIndex'] != null && item['sessionIndex'] is! int)) {
        throw FeedbackFailure.unavailable;
      }
      final messageIndex = item['messageIndex'] as int;
      final sessionIndex = item['sessionIndex'] as int?;
      if (messageIndex < 0 || (sessionIndex != null && sessionIndex < 1)) {
        throw FeedbackFailure.unavailable;
      }
      evidence.add(
        FeedbackEvidence(
          messageIndex: messageIndex,
          sessionIndex: sessionIndex,
        ),
      );
    }
    return evidence;
  }

  DateTime _parseDate(String value) {
    final match = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch(value);
    if (match == null) throw FeedbackFailure.unavailable;
    final year = int.tryParse(match.group(1)!);
    final month = int.tryParse(match.group(2)!);
    final day = int.tryParse(match.group(3)!);
    if (year == null || month == null || day == null) {
      throw FeedbackFailure.unavailable;
    }
    final date = DateTime(year, month, day);
    if (_dateKey(date) != value) throw FeedbackFailure.unavailable;
    return date;
  }

  String _dateKey(DateTime date) =>
      '${date.year.toString().padLeft(4, '0')}-'
      '${date.month.toString().padLeft(2, '0')}-'
      '${date.day.toString().padLeft(2, '0')}';
}
