import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';

class ProfileForm extends StatelessWidget {
  const ProfileForm({
    required this.name,
    required this.language,
    required this.mode,
    required this.onNameChanged,
    required this.onLanguageSelected,
    required this.onModeSelected,
    required this.onSubmit,
    this.initial = false,
    this.isSaving = false,
    this.nameError,
    this.saveError,
    this.selectionNotice,
    this.profileAvatar,
    this.personalDetails,
    this.additionalDetails,
    this.unavailableLanguages = const {},
    this.unavailableModes = const {},
    this.onBack,
    super.key,
  });

  final String name;
  final LearningLanguage language;
  final ConversationMode mode;
  final ValueChanged<String> onNameChanged;
  final ValueChanged<LearningLanguage> onLanguageSelected;
  final ValueChanged<ConversationMode> onModeSelected;
  final VoidCallback? onSubmit;
  final VoidCallback? onBack;
  final bool initial;
  final bool isSaving;
  final String? nameError;
  final String? saveError;
  final Widget? selectionNotice;
  final Widget? profileAvatar;
  final Widget? personalDetails;

  /// 会話モードの下に置く任意項目。
  final Widget? additionalDetails;
  final Set<LearningLanguage> unavailableLanguages;
  final Set<ConversationMode> unavailableModes;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final compact = CompactLayout.isEnabled(context);
    return AppScaffold(
      title: initial ? l10n.mockInitialSettings : l10n.mockProfile,
      backButton: !initial,
      onBack: onBack,
      child: ListView(
        padding: compact
            ? const EdgeInsets.fromLTRB(16, 8, 16, 16)
            : const EdgeInsets.fromLTRB(20, 8, 20, 32),
        children: [
          if (initial)
            Text(l10n.mockInitialDescription, textAlign: TextAlign.center)
          else if (!compact)
            profileAvatar ?? const SizedBox.shrink(),
          SizedBox(height: compact ? 8 : 24),
          AppCard(
            padding: EdgeInsets.all(compact ? 12 : 20),
            child: Row(
              children: [
                if (compact && !initial && profileAvatar != null) ...[
                  profileAvatar ?? const SizedBox.shrink(),
                  const SizedBox(width: 12),
                ],
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _FieldHeading(
                        icon: Icons.person_outline,
                        title: l10n.mockName,
                      ),
                      SizedBox(height: compact ? 8 : 16),
                      TextFormField(
                        initialValue: name,
                        enabled: !isSaving,
                        onChanged: onNameChanged,
                        textInputAction: TextInputAction.done,
                        decoration: InputDecoration(
                          hintText: l10n.mockNameHint,
                          errorText: nameError,
                          errorMaxLines: 3,
                        ),
                        maxLength: 32,
                        maxLengthEnforcement: MaxLengthEnforcement.none,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (personalDetails case final Widget details) ...[
            SizedBox(height: compact ? 8 : 20),
            details,
          ],
          SizedBox(height: compact ? 8 : 20),
          AppCard(
            padding: EdgeInsets.all(compact ? 12 : 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _FieldHeading(
                  icon: Icons.public_rounded,
                  title: l10n.mockLanguage,
                ),
                SizedBox(height: compact ? 4 : 12),
                Text(l10n.mockLanguageHint),
                SizedBox(height: compact ? 8 : 16),
                _LanguageOptions(
                  selected: language,
                  unavailable: unavailableLanguages,
                  onSelected: isSaving ? null : onLanguageSelected,
                ),
              ],
            ),
          ),
          SizedBox(height: compact ? 8 : 20),
          AppCard(
            padding: EdgeInsets.all(compact ? 12 : 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _FieldHeading(icon: Icons.forum_outlined, title: l10n.mockMode),
                SizedBox(height: compact ? 4 : 12),
                Text(l10n.mockModeHint),
                SizedBox(height: compact ? 8 : 16),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (final mode in ConversationMode.values)
                      Expanded(
                        child: Padding(
                          padding: EdgeInsets.only(
                            right: mode == ConversationMode.daily ? 6 : 0,
                            left: mode == ConversationMode.business ? 6 : 0,
                          ),
                          child: _ModeOption(
                            mode: mode,
                            isSelected: this.mode == mode,
                            isAvailable: !unavailableModes.contains(mode),
                            onTap: isSaving ? null : () => onModeSelected(mode),
                          ),
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
          SizedBox(height: compact ? 8 : 20),
          if (additionalDetails case final Widget details) ...[
            details,
            SizedBox(height: compact ? 8 : 20),
          ],
          if (selectionNotice case final Widget notice) notice,
          if (saveError case final String message) InlineError(message),
          SizedBox(height: compact ? 12 : 28),
          PrimaryActionButton(
            label: initial ? l10n.mockCompleteSetup : l10n.mockSave,
            isSaving: isSaving,
            onPressed: onSubmit,
          ),
        ],
      ),
    );
  }
}

class _LanguageOptions extends StatelessWidget {
  const _LanguageOptions({
    required this.selected,
    required this.onSelected,
    required this.unavailable,
  });

  final LearningLanguage selected;
  final ValueChanged<LearningLanguage>? onSelected;
  final Set<LearningLanguage> unavailable;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final colors = Theme.of(context).colorScheme;
      final compact = CompactLayout.isEnabled(context);
      final columns =
          constraints.maxWidth < 300 ||
              MediaQuery.textScalerOf(context).scale(14) > 18
          ? 2
          : 4;
      final width = (constraints.maxWidth - (columns - 1) * 8) / columns;
      return Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final language in LearningLanguage.values)
            SizedBox(
              width: width,
              child: Semantics(
                key: ValueKey('language-${language.name}'),
                selected: selected == language,
                button: true,
                child: AppCard(
                  padding: EdgeInsets.symmetric(vertical: compact ? 8 : 12),
                  highlighted: selected == language,
                  tint: unavailable.contains(language)
                      ? colors.surfaceContainerHighest
                      : null,
                  onTap: onSelected == null
                      ? null
                      : () => onSelected?.call(language),
                  child: Column(
                    children: [
                      Text(
                        language.flag,
                        style: Theme.of(context).textTheme.headlineSmall,
                      ),
                      SizedBox(height: compact ? 4 : 8),
                      Text(
                        language.label(context.l10n),
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: 4),
                      Icon(
                        unavailable.contains(language)
                            ? Icons.lock_outline
                            : selected == language
                            ? Icons.check_circle_rounded
                            : Icons.radio_button_unchecked,
                        color: selected == language
                            ? colors.primary
                            : colors.outlineVariant,
                        size: 16,
                      ),
                    ],
                  ),
                ),
              ),
            ),
        ],
      );
    },
  );
}

class _ModeOption extends StatelessWidget {
  const _ModeOption({
    required this.mode,
    required this.isSelected,
    required this.isAvailable,
    required this.onTap,
  });

  final ConversationMode mode;
  final bool isSelected;
  final bool isAvailable;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final compact = CompactLayout.isEnabled(context);
    return Semantics(
      key: ValueKey('mode-${mode.name}'),
      selected: isSelected,
      button: true,
      child: AppCard(
        padding: EdgeInsets.all(compact ? 8 : 12),
        highlighted: isSelected,
        tint: isAvailable ? null : colors.surfaceContainerHighest,
        onTap: onTap,
        child: Column(
          children: [
            Flex(
              direction: compact ? Axis.horizontal : Axis.vertical,
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                if (compact)
                  Icon(
                    mode.icon,
                    color: isAvailable
                        ? colors.primary
                        : colors.onSurfaceVariant,
                  ),
                Align(
                  alignment: Alignment.topRight,
                  child: Icon(
                    !isAvailable
                        ? Icons.lock_outline
                        : isSelected
                        ? Icons.check_circle_rounded
                        : Icons.radio_button_unchecked_rounded,
                    color: isSelected ? colors.primary : colors.outlineVariant,
                    size: 20,
                  ),
                ),
                if (!compact)
                  Center(
                    child: Icon(
                      mode.icon,
                      size: 40,
                      color: isAvailable
                          ? colors.primary
                          : colors.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
            SizedBox(height: compact ? 8 : 16),
            Text(mode.label(context.l10n), textAlign: TextAlign.center),
          ],
        ),
      ),
    );
  }
}

class _FieldHeading extends StatelessWidget {
  const _FieldHeading({required this.icon, required this.title});

  final IconData icon;
  final String title;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Icon(icon, color: Theme.of(context).colorScheme.primary),
      const SizedBox(width: 10),
      Expanded(
        child: Text(
          title,
          style: Theme.of(
            context,
          ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
        ),
      ),
    ],
  );
}
