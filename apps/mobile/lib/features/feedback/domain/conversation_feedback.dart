import 'package:halolang/core/models/learning_preferences.dart';

enum FeedbackAxis { vocabulary, structure, clarity, grammar, naturalness }

enum FeedbackHint {
  varyVocabulary,
  addReason,
  shorterSentences,
  checkGrammar,
  askFollowUp,
}

class FeedbackEvidence {
  const FeedbackEvidence({required this.messageIndex, this.sessionIndex});

  final int messageIndex;
  final int? sessionIndex;
}

class ConversationFeedback {
  ConversationFeedback({
    required Map<FeedbackAxis, int?> scores,
    required List<FeedbackHint> hints,
    required this.createdAt,
    Map<FeedbackAxis, String> reasons = const {},
    Map<FeedbackAxis, List<FeedbackEvidence>> evidenceMessageIndices = const {},
    this.strength,
    List<FeedbackEvidence> strengthEvidenceMessageIndices = const [],
    this.nextStep,
    List<FeedbackEvidence> nextStepEvidenceMessageIndices = const [],
  }) : scores = Map.unmodifiable(scores),
       hints = List.unmodifiable(hints),
       reasons = Map.unmodifiable(reasons),
       evidenceMessageIndices = Map.unmodifiable({
         for (final entry in evidenceMessageIndices.entries)
           entry.key: List<FeedbackEvidence>.unmodifiable(entry.value),
       }),
       strengthEvidenceMessageIndices = List.unmodifiable(
         strengthEvidenceMessageIndices,
       ),
       nextStepEvidenceMessageIndices = List.unmodifiable(
         nextStepEvidenceMessageIndices,
       );

  final Map<FeedbackAxis, int?> scores;
  final List<FeedbackHint> hints;
  final DateTime createdAt;
  final Map<FeedbackAxis, String> reasons;
  final Map<FeedbackAxis, List<FeedbackEvidence>> evidenceMessageIndices;
  final String? strength;
  final List<FeedbackEvidence> strengthEvidenceMessageIndices;
  final String? nextStep;
  final List<FeedbackEvidence> nextStepEvidenceMessageIndices;
}

enum DailyFeedbackKind { chat, call }

abstract interface class DailyFeedbackInvalidation {
  Stream<void> get dailyFeedbackInvalidations;
}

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
