import 'package:dio/dio.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';

/// 会話 ID や日付以外の識別子を送らず、利用者の発話だけを評価 API へ送る。
///
/// 振り返りはサーバー側で外部 AI（OpenAI）が生成・検査するため、
/// [externalAiGate] が送信を許可しない場合は API を呼ばずに拒否する。
class DioFeedbackRepository {
  const DioFeedbackRepository(this._api, {required this._externalAiGate});

  final ApiClient _api;
  final ExternalAiSendGate _externalAiGate;

  Future<ConversationFeedback> generateFromMessages({
    required String path,
    required LearningLanguage learningLanguage,
    required ConversationMode conversationMode,
    required List<String> messages,
    DateTime? date,
    bool forCall = false,
  }) async {
    if (path != '/v1/feedback/generate' &&
        path != '/v1/feedback/daily/chat' &&
        path != '/v1/feedback/daily/call') {
      throw FeedbackFailure.unavailable;
    }
    final payload = <String, Object?>{
      if (date != null) 'date': _dateKey(date),
      'confirmation': forCall
          ? 'CALL_FEEDBACK'
          : date != null
          ? 'GENERATE_DAILY_FEEDBACK'
          : 'GENERATE_FEEDBACK',
      'language': switch (learningLanguage) {
        LearningLanguage.ja => 'ja',
        LearningLanguage.en => 'en',
        LearningLanguage.zh => 'zh-Hans',
        LearningLanguage.ko => 'ko',
      },
      'mode': conversationMode.name,
      'messages': messages,
    };
    if (messages.length < 3) throw FeedbackFailure.insufficientMaterial;
    if (!await _allowsExternalSend()) {
      // 専用の失敗種別と文言は親の ARB 追加後に差し替える。
      throw FeedbackFailure.unavailable;
    }
    try {
      final response = await _api.request('POST', path, data: payload);
      if (response.statusCode == 200) {
        return _decode(response.data, messages.length);
      }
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

  Future<bool> _allowsExternalSend() async {
    try {
      return await _externalAiGate.allowsExternalSend();
    } on Object {
      return false;
    }
  }

  String _dateKey(DateTime date) =>
      '${date.year.toString().padLeft(4, '0')}-'
      '${date.month.toString().padLeft(2, '0')}-'
      '${date.day.toString().padLeft(2, '0')}';

  ConversationFeedback _decode(Object? data, int messageCount) {
    if (data case {
      'feedback': {
        'createdAt': final int createdAt,
        'scores': final Map<String, Object?> scores,
        'reasons': final Map<String, Object?> reasons,
        'evidenceMessageIndices':
            final Map<String, Object?> evidenceMessageIndices,
        'strength': final String strength,
        'strengthEvidenceMessageIndices':
            final List<Object?> strengthEvidenceMessageIndices,
        'nextStep': final String nextStep,
        'nextStepEvidenceMessageIndices':
            final List<Object?> nextStepEvidenceMessageIndices,
        'hints': final List<Object?> hints,
      },
    }) {
      final parsedScores = <FeedbackAxis, int?>{};
      final parsedReasons = <FeedbackAxis, String>{};
      final parsedEvidence = <FeedbackAxis, List<FeedbackEvidence>>{};
      if (scores.length != FeedbackAxis.values.length ||
          reasons.length != FeedbackAxis.values.length ||
          evidenceMessageIndices.length != FeedbackAxis.values.length) {
        throw FeedbackFailure.unavailable;
      }
      for (final axis in FeedbackAxis.values) {
        final score = scores[axis.name];
        final reason = reasons[axis.name];
        if (!scores.containsKey(axis.name) ||
            (score != null && (score is! int || score < 1 || score > 5)) ||
            reason is! String ||
            reason.trim().isEmpty) {
          throw FeedbackFailure.unavailable;
        }
        final parsedScore = score is int ? score : null;
        parsedScores[axis] = parsedScore;
        parsedReasons[axis] = reason;
        final axisEvidence = _parseEvidence(
          evidenceMessageIndices[axis.name],
          messageCount,
        );
        parsedEvidence[axis] = axisEvidence;
        final evidenceCount = axisEvidence.length;
        if ((parsedScore == null && evidenceCount != 0) ||
            (parsedScore != null && evidenceCount == 0) ||
            (parsedScore != null && parsedScore >= 4 && evidenceCount < 2) ||
            (parsedScore == 5 && evidenceCount < 3)) {
          throw FeedbackFailure.unavailable;
        }
      }
      final parsedStrengthEvidence = _parseEvidence(
        strengthEvidenceMessageIndices,
        messageCount,
      );
      final parsedNextStepEvidence = _parseEvidence(
        nextStepEvidenceMessageIndices,
        messageCount,
      );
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
      if (parsedHints.length > 2 ||
          createdAt <= 0 ||
          parsedScores.values.every((score) => score == null) ||
          strength.trim().isEmpty ||
          nextStep.trim().isEmpty ||
          parsedStrengthEvidence.isEmpty ||
          parsedNextStepEvidence.isEmpty) {
        throw FeedbackFailure.unavailable;
      }
      return ConversationFeedback(
        scores: parsedScores,
        hints: parsedHints,
        reasons: parsedReasons,
        evidenceMessageIndices: parsedEvidence,
        strength: strength,
        strengthEvidenceMessageIndices: parsedStrengthEvidence,
        nextStep: nextStep,
        nextStepEvidenceMessageIndices: parsedNextStepEvidence,
        createdAt: DateTime.fromMillisecondsSinceEpoch(createdAt, isUtc: true),
      );
    }
    throw FeedbackFailure.unavailable;
  }

  List<FeedbackEvidence> _parseEvidence(Object? value, int messageCount) {
    if (value is! List<Object?> || value.length > 3) {
      throw FeedbackFailure.unavailable;
    }
    final indices = <int>{};
    for (final item in value) {
      if (item is! int ||
          item < 0 ||
          item >= messageCount ||
          !indices.add(item)) {
        throw FeedbackFailure.unavailable;
      }
    }
    return [for (final index in indices) FeedbackEvidence(messageIndex: index)];
  }
}
