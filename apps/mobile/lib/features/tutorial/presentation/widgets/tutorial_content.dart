import 'package:flutter/material.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';

class TutorialContent extends StatelessWidget {
  const TutorialContent({
    required this.page,
    required this.onPageChanged,
    this.onCompleted,
    this.readOnly = false,
    this.isSaving = false,
    this.errorMessage,
    super.key,
  });

  final int page;
  final ValueChanged<int> onPageChanged;
  final VoidCallback? onCompleted;
  final bool readOnly;
  final bool isSaving;
  final String? errorMessage;

  @override
  Widget build(BuildContext context) {
    const pages = ['one', 'two', 'three', 'four'];
    final colors = Theme.of(context).colorScheme;
    final compact = CompactLayout.isEnabled(context);
    return AppScaffold(
      title: readOnly ? context.l10n.mockTutorial : null,
      backButton: readOnly,
      vividBackground: true,
      child: Column(
        children: [
          Expanded(
            child: PageView.builder(
              itemCount: pages.length,
              physics: isSaving ? const NeverScrollableScrollPhysics() : null,
              onPageChanged: onPageChanged,
              itemBuilder: (context, index) => SingleChildScrollView(
                padding: compact
                    ? const EdgeInsets.fromLTRB(20, 12, 20, 12)
                    : const EdgeInsets.fromLTRB(24, 36, 24, 16),
                child: Column(
                  children: [
                    _TutorialHeading(
                      title: context.l10n.mockTutorialTitle(pages[index]),
                    ),
                    SizedBox(height: compact ? 12 : 28),
                    switch (index) {
                      0 => const _TutorialCallPreview(),
                      1 => const _TutorialChatPreview(),
                      2 => const _TutorialLanguagePreview(),
                      _ => const _TutorialReassurance(),
                    },
                    SizedBox(height: compact ? 12 : 28),
                    Text(
                      context.l10n.mockTutorialBody(pages[index]),
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                        height: 1.8,
                        color: colors.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          Semantics(
            label: context.l10n.mockPagePosition(page + 1, 4),
            child: ExcludeSemantics(
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  for (var i = 0; i < 4; i++)
                    Container(
                      margin: const EdgeInsets.all(6),
                      width: page == i ? 24 : 9,
                      height: 9,
                      decoration: BoxDecoration(
                        color: page == i
                            ? colors.primary
                            : colors.outlineVariant,
                        borderRadius: BorderRadius.circular(9),
                      ),
                    ),
                ],
              ),
            ),
          ),
          Padding(
            padding: EdgeInsets.all(compact ? 12 : 24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (errorMessage case final String message)
                  InlineError(message),
                if (page == 3 && !readOnly)
                  PrimaryActionButton(
                    label: context.l10n.mockGetStarted,
                    isSaving: isSaving,
                    onPressed: onCompleted,
                  )
                else
                  const SizedBox(height: 52),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _TutorialHeading extends StatelessWidget {
  const _TutorialHeading({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    final lines = title.split('\n');
    return Text.rich(
      TextSpan(
        children: [
          for (var index = 0; index < lines.length; index++)
            TextSpan(
              text: '${index == 0 ? '' : '\n'}${lines[index]}',
              style: TextStyle(
                color: index == 0
                    ? Theme.of(context).colorScheme.onSurface
                    : Theme.of(context).colorScheme.primary,
              ),
            ),
        ],
      ),
      textAlign: TextAlign.center,
      style: Theme.of(context).textTheme.headlineMedium?.copyWith(
        height: 1.5,
        fontWeight: FontWeight.w800,
      ),
    );
  }
}

class _TutorialCallPreview extends StatelessWidget {
  const _TutorialCallPreview();

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Container(
      width: 235,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: colors.surface,
        border: Border.all(color: colors.outlineVariant, width: 5),
        borderRadius: BorderRadius.circular(36),
        boxShadow: [
          BoxShadow(
            color: colors.primary.withValues(alpha: .12),
            blurRadius: 28,
            offset: const Offset(0, 12),
          ),
        ],
      ),
      child: Column(
        children: [
          Container(
            width: 60,
            height: 5,
            decoration: BoxDecoration(
              color: colors.outlineVariant,
              borderRadius: BorderRadius.circular(8),
            ),
          ),
          const SizedBox(height: 18),
          const AppAvatar(size: 76, language: LearningLanguage.en),
          const SizedBox(height: 8),
          Text(
            '${context.l10n.mockAI} · ${context.l10n.mockMaleVoice}',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleSmall,
          ),
          const SizedBox(height: 6),
          Text(context.l10n.mockCallTime),
          const SizedBox(height: 14),
          AppCard(
            tint: colors.primaryContainer,
            padding: const EdgeInsets.all(12),
            child: Text(
              LearningLanguage.en.samples.mockCallOriginal,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ),
          const SizedBox(height: 16),
          ExcludeSemantics(
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceEvenly,
              children: [
                Icon(Icons.mic_off_outlined, color: colors.onSurfaceVariant),
                CircleAvatar(
                  backgroundColor: colors.error,
                  foregroundColor: colors.onError,
                  child: const Icon(Icons.call_end_rounded),
                ),
                Icon(Icons.volume_up_outlined, color: colors.onSurfaceVariant),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _TutorialChatPreview extends StatelessWidget {
  const _TutorialChatPreview();

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return AppCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        children: [
          Row(
            children: [
              const AppAvatar(size: 42, language: LearningLanguage.en),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '${context.l10n.mockAI} · ${context.l10n.mockMaleVoice}',
                  style: Theme.of(context).textTheme.titleSmall,
                ),
              ),
              Icon(Icons.call_outlined, color: colors.primary),
            ],
          ),
          const Divider(height: 28),
          for (final sample in ['greeting', 'reply', 'question'])
            Align(
              alignment: sample == 'reply'
                  ? Alignment.centerRight
                  : Alignment.centerLeft,
              child: Container(
                constraints: const BoxConstraints(maxWidth: 220),
                margin: const EdgeInsets.only(bottom: 12),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: sample == 'reply'
                      ? colors.primary
                      : colors.surfaceContainerLow,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Text(
                  LearningLanguage.en.samples.mockMessage(sample),
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: sample == 'reply'
                        ? colors.onPrimary
                        : colors.onSurface,
                  ),
                ),
              ),
            ),
          const SizedBox(height: 4),
          Row(
            children: [
              Expanded(
                child: Text(
                  context.l10n.mockMessageHint,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ),
              Icon(Icons.send_rounded, color: colors.primary),
            ],
          ),
        ],
      ),
    );
  }
}

class _TutorialLanguagePreview extends StatelessWidget {
  const _TutorialLanguagePreview();

  @override
  Widget build(BuildContext context) => Column(
    children: [
      for (var row = 0; row < 2; row++)
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: Row(
            children: [
              for (var column = 0; column < 2; column++) ...[
                if (column > 0) const SizedBox(width: 12),
                Expanded(
                  child: AppCard(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      children: [
                        Text(
                          LearningLanguage.values[row * 2 + column].flag,
                          style: Theme.of(context).textTheme.headlineLarge,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          LearningLanguage.values[row * 2 + column].label(
                            context.l10n,
                          ),
                          textAlign: TextAlign.center,
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      const SizedBox(height: 12),
      Row(
        children: [
          for (final mode in ConversationMode.values) ...[
            if (mode == ConversationMode.business) const SizedBox(width: 12),
            Expanded(
              child: AppCard(
                padding: const EdgeInsets.all(16),
                tint: mode == ConversationMode.daily
                    ? Theme.of(context).colorScheme.primaryContainer
                    : Theme.of(context).colorScheme.secondaryContainer,
                child: Column(
                  children: [
                    Icon(
                      mode.icon,
                      size: 36,
                      color: mode == ConversationMode.daily
                          ? Theme.of(context).colorScheme.primary
                          : Theme.of(context).colorScheme.secondary,
                    ),
                    const SizedBox(height: 10),
                    Text(
                      mode.label(context.l10n),
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    ],
  );
}

class _TutorialReassurance extends StatelessWidget {
  const _TutorialReassurance();

  @override
  Widget build(BuildContext context) => Column(
    children: [
      for (final concern in ['mistakes', 'words'])
        Padding(
          padding: EdgeInsets.only(
            left: concern == 'words' ? 36 : 0,
            right: concern == 'mistakes' ? 36 : 0,
            bottom: 16,
          ),
          child: AppCard(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                Icon(
                  Icons.chat_bubble_outline_rounded,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(context.l10n.mockTutorialConcern(concern)),
                ),
              ],
            ),
          ),
        ),
      ConversationArt(width: CompactLayout.isEnabled(context) ? 80 : 120),
      for (final benefit in ['anytime', 'pace', 'confidence'])
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(
            children: [
              Icon(
                Icons.check_circle_rounded,
                color: Theme.of(context).colorScheme.primary,
              ),
              const SizedBox(width: 12),
              Expanded(child: Text(context.l10n.mockTutorialBenefit(benefit))),
            ],
          ),
        ),
    ],
  );
}
