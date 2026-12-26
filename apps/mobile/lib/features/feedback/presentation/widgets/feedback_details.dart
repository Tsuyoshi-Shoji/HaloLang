import 'package:flutter/material.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/l10n/app_localizations.dart';

class FeedbackDetails extends StatelessWidget {
  const FeedbackDetails({
    required this.feedback,
    this.showCreatedAt = false,
    super.key,
  });

  final ConversationFeedback feedback;
  final bool showCreatedAt;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (showCreatedAt)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(
              MaterialLocalizations.of(
                context,
              ).formatMediumDate(feedback.createdAt.toLocal()),
            ),
          ),
        for (final axis in FeedbackAxis.values)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.mockFeedbackAxis(axis.name)),
            trailing: Text(switch (feedback.scores[axis]) {
              final score? => l10n.mockScore(score),
              null => l10n.feedbackUnscored,
            }),
            subtitle: _AxisFeedbackDetails(
              reason: feedback.reasons[axis],
              evidence: feedback.evidenceMessageIndices[axis] ?? const [],
            ),
          ),
        if (feedback.strength case final strength?)
          _FeedbackSummary(
            title: l10n.feedbackStrength,
            text: strength,
            evidence: feedback.strengthEvidenceMessageIndices,
          ),
        if (feedback.nextStep case final nextStep?)
          _FeedbackSummary(
            title: l10n.feedbackNextStep,
            text: nextStep,
            evidence: feedback.nextStepEvidenceMessageIndices,
          )
        else if (feedback.hints.isNotEmpty) ...[
          SectionTitle(l10n.mockHints),
          for (final hint in feedback.hints)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(l10n.feedbackPracticeHint(hint.name)),
            ),
        ],
      ],
    );
  }
}

class _AxisFeedbackDetails extends StatelessWidget {
  const _AxisFeedbackDetails({required this.reason, required this.evidence});

  final String? reason;
  final List<FeedbackEvidence> evidence;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final evidenceText = _formatEvidence(l10n, evidence);
    if (reason == null && evidenceText == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (reason case final value?) Text(value),
          if (evidenceText != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                evidenceText,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _FeedbackSummary extends StatelessWidget {
  const _FeedbackSummary({
    required this.title,
    required this.text,
    required this.evidence,
  });

  final String title;
  final String text;
  final List<FeedbackEvidence> evidence;

  @override
  Widget build(BuildContext context) {
    final evidenceText = _formatEvidence(context.l10n, evidence);
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SectionTitle(title),
          Text(text),
          if (evidenceText != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                evidenceText,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

String? _formatEvidence(
  AppLocalizations l10n,
  List<FeedbackEvidence> evidence,
) {
  if (evidence.isEmpty) return null;
  return evidence
      .map((item) {
        final sessionIndex = item.sessionIndex;
        return sessionIndex == null
            ? l10n.feedbackEvidenceMessage(item.messageIndex + 1)
            : l10n.feedbackEvidenceCallMessage(
                sessionIndex,
                item.messageIndex + 1,
              );
      })
      .join(' · ');
}
