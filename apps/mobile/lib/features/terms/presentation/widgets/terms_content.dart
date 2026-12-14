import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';

class TermsContent extends StatelessWidget {
  const TermsContent({
    required this.notice,
    required this.adultConfirmationLabel,
    required this.isAdultConfirmed,
    required this.onAdultConfirmationChanged,
    this.terms,
    this.privacy,
    this.readOnly = false,
    this.isLoading = false,
    this.isSaving = false,
    this.loadError,
    this.saveError,
    this.onRetry,
    this.onAgree,
    this.onDecline,
    super.key,
  });

  final String notice;
  final String adultConfirmationLabel;
  final bool isAdultConfirmed;
  final ValueChanged<bool> onAdultConfirmationChanged;
  final String? terms;
  final String? privacy;
  final bool readOnly;
  final bool isLoading;
  final bool isSaving;
  final String? loadError;
  final String? saveError;
  final VoidCallback? onRetry;
  final VoidCallback? onAgree;
  final VoidCallback? onDecline;

  @override
  Widget build(BuildContext context) => AppScaffold(
    title: readOnly ? context.l10n.mockLegalTitle : null,
    backButton: readOnly,
    child: Padding(
      padding: EdgeInsets.all(CompactLayout.isEnabled(context) ? 16 : 24),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final compact = CompactLayout.isEnabled(context);
          final header = Column(
            children: [
              if (!readOnly) ...[
                const AppBrand(),
                SizedBox(height: compact ? 12 : 24),
                Text(
                  context.l10n.mockLegalTitle,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                SizedBox(height: compact ? 12 : 24),
              ],
            ],
          );
          final documentCard = AppCard(
            padding: EdgeInsets.all(compact ? 12 : 20),
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    notice,
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.primary,
                    ),
                  ),
                  if (!readOnly)
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      value: isAdultConfirmed,
                      onChanged: isSaving
                          ? null
                          : (value) =>
                                onAdultConfirmationChanged(value ?? false),
                      title: Text(adultConfirmationLabel),
                    ),
                  if (isLoading)
                    const Center(child: CircularProgressIndicator()),
                  if (loadError case final String message) ...[
                    InlineError(message),
                    TextButton(
                      onPressed: onRetry,
                      child: Text(context.l10n.startupRetry),
                    ),
                  ],
                  if (terms case final String body) ...[
                    SectionTitle(context.l10n.mockTerms),
                    Text(body),
                  ],
                  if (privacy case final String body) ...[
                    SectionTitle(context.l10n.mockPrivacy),
                    Text(body),
                  ],
                ],
              ),
            ),
          );
          final actions = Column(
            children: [
              if (saveError case final String message) InlineError(message),
              SizedBox(height: compact ? 12 : 24),
              PrimaryActionButton(
                label: context.l10n.mockAgree,
                isSaving: isSaving,
                onPressed: isAdultConfirmed ? onAgree : null,
              ),
              TextButton(
                onPressed: isSaving ? null : onDecline,
                child: Text(context.l10n.mockDisagree),
              ),
            ],
          );
          final minimumHeight = readOnly
              ? 180.0
              : 600.0 * MediaQuery.textScalerOf(context).scale(1);
          return SingleChildScrollView(
            child: SizedBox(
              height: math.max(constraints.maxHeight, minimumHeight),
              child: Column(
                children: [
                  header,
                  Expanded(child: documentCard),
                  if (!readOnly) actions,
                ],
              ),
            ),
          );
        },
      ),
    ),
  );
}
