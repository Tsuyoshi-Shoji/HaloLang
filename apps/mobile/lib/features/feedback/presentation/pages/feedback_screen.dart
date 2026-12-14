import 'dart:async';

import 'package:flutter/material.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';

class FeedbackScreen extends StatefulWidget {
  const FeedbackScreen({
    required this.repository,
    required this.conversationId,
    required this.fetchEntitlement,
    super.key,
  });

  final FeedbackRepository repository;
  final String conversationId;
  final FetchEntitlementUseCase fetchEntitlement;

  @override
  State<FeedbackScreen> createState() => _FeedbackScreenState();
}

class _FeedbackScreenState extends State<FeedbackScreen> {
  ConversationFeedback? _feedback;
  FeedbackFailure? _failure;
  bool _busy = false;
  bool _loaded = false;
  bool _canGenerate = false;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() => _run(() async {
    final result = await widget.repository.load(widget.conversationId);
    final entitlement = await widget.fetchEntitlement();
    if (!mounted) return;
    setState(() {
      _feedback = result;
      _loaded = true;
      _canGenerate =
          entitlement is Success<Plan> &&
          hasPaidSubscription(entitlement.value);
    });
  });

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _failure = null;
    });
    try {
      await action();
    } on FeedbackFailure catch (failure) {
      if (mounted) setState(() => _failure = failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _confirm({required bool delete}) async {
    final l10n = context.l10n;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(
          delete ? l10n.mockDeleteFeedback : l10n.mockReviewConversation,
        ),
        content: Text(
          delete ? l10n.feedbackDeleteConfirmation : l10n.feedbackConsent,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(
              delete
                  ? l10n.settingDeleteHistoryConfirm
                  : l10n.mockReviewConversation,
            ),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true) return;
    await _run(() async {
      if (delete) {
        await widget.repository.delete(widget.conversationId);
        if (mounted) setState(() => _feedback = null);
      } else {
        final result = await widget.repository.generate(widget.conversationId);
        if (mounted) setState(() => _feedback = result);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final failure = _failure;
    final feedback = _feedback;
    return AppScaffold(
      title: l10n.mockFeedback,
      backButton: true,
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Text(l10n.feedbackInformational),
          if (_busy) const LinearProgressIndicator(),
          if (failure != null)
            InlineError(switch (failure) {
              FeedbackFailure.insufficientMaterial => l10n.feedbackInsufficient,
              FeedbackFailure.rateLimited => l10n.chatQuotaExceeded,
              FeedbackFailure.conflict => l10n.chatRequestConflict,
              FeedbackFailure.safetyBlocked => l10n.chatSafetyBlocked,
              FeedbackFailure.planRequired => l10n.feedbackPlanRequired,
              FeedbackFailure.unavailable => l10n.chatServiceUnavailable,
            }),
          if (feedback != null) ...[
            _FeedbackResult(feedback: feedback),
            TextButton(
              onPressed: _busy ? null : () => _confirm(delete: true),
              child: Text(l10n.mockDeleteFeedback),
            ),
          ] else if (_loaded) ...[
            if (!_canGenerate) Text(l10n.feedbackPlanRequired),
            if (_canGenerate)
              FilledButton(
                onPressed: _busy ? null : () => _confirm(delete: false),
                child: Text(l10n.mockReviewConversation),
              ),
          ],
          if (failure != null)
            TextButton(
              onPressed: _busy ? null : _load,
              child: Text(l10n.chatRetry),
            ),
        ],
      ),
    );
  }
}

class _FeedbackResult extends StatelessWidget {
  const _FeedbackResult({required this.feedback});

  final ConversationFeedback feedback;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          MaterialLocalizations.of(
            context,
          ).formatMediumDate(feedback.createdAt.toLocal()),
        ),
        for (final axis in FeedbackAxis.values)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.mockFeedbackAxis(axis.name)),
            trailing: Text(switch (feedback.scores[axis]) {
              final score? => l10n.mockScore(score),
              null => l10n.feedbackUnscored,
            }),
          ),
        if (feedback.hints.isNotEmpty) SectionTitle(l10n.mockHints),
        for (final hint in feedback.hints)
          Text(l10n.feedbackPracticeHint(hint.name)),
      ],
    );
  }
}
