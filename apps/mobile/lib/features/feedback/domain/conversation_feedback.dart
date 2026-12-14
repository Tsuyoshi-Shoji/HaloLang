import 'package:halolang/core/models/learning_preferences.dart';

enum FeedbackAxis { vocabulary, structure, clarity, grammar, naturalness }

enum FeedbackHint {
  varyVocabulary,
  addReason,
  shorterSentences,
  checkGrammar,
  askFollowUp,
}

class ConversationFeedback {
  ConversationFeedback({
    required Map<FeedbackAxis, int?> scores,
    required List<FeedbackHint> hints,
    required this.createdAt,
  }) : scores = Map.unmodifiable(scores),
       hints = List.unmodifiable(hints);

  final Map<FeedbackAxis, int?> scores;
  final List<FeedbackHint> hints;
  final DateTime createdAt;
}

enum DailyFeedbackKind { chat, call }

class DailyFeedback {
  const DailyFeedback({required this.date, this.chat, this.call});

  final DateTime date;
  final ConversationFeedback? chat;
  final ConversationFeedback? call;
}

enum FeedbackFailure implements Exception {
  insufficientMaterial,
  rateLimited,
  conflict,
  unavailable,
  safetyBlocked,
  planRequired,
}

abstract interface class FeedbackRepository {
  Future<ConversationFeedback?> load(String conversationId);
  Future<ConversationFeedback> generate(String conversationId);
  Future<void> delete(String conversationId);
  Future<Map<DateTime, DailyFeedback>> loadMonth(DateTime month);
  Future<ConversationFeedback> generateChatForDay({
    required DateTime date,
    required DateTime startAt,
    required DateTime endAt,
  });
  Future<ConversationFeedback> submitCallForDay({
    required DateTime date,
    required String sessionId,
    required LearningLanguage learningLanguage,
    required ConversationMode conversationMode,
    required List<String> messages,
  });
  Future<void> deleteDaily(DateTime date, DailyFeedbackKind kind);
}
