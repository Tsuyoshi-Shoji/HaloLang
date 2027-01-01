import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:halolang/l10n/app_localizations.dart';

class ExternalAiConsentSettingsScreen extends StatelessWidget {
  const ExternalAiConsentSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      BlocConsumer<ExternalAiConsentCubit, ExternalAiConsentState>(
        listenWhen: (previous, current) =>
            previous.saveStatus != current.saveStatus &&
            current.saveStatus == OperationStatus.success &&
            current.decision == ExternalAiConsentDecision.declined,
        listener: (context, state) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                AppLocalizations.of(context).externalAiConsentWithdrawn,
              ),
            ),
          );
        },
        builder: (context, state) {
          final l10n = AppLocalizations.of(context);
          final cubit = context.read<ExternalAiConsentCubit>();
          final isBusy =
              state.statusLoadStatus == OperationStatus.loading ||
              state.saveStatus == OperationStatus.loading;
          final withdrawalFailed =
              state.saveStatus == OperationStatus.failure &&
              state.decision == ExternalAiConsentDecision.declined;
          final statusText = withdrawalFailed
              ? null
              : switch (state.consentStatus) {
                  ExternalAiConsentStatus.accepted =>
                    l10n.externalAiConsentStatusAccepted,
                  ExternalAiConsentStatus.declined =>
                    l10n.externalAiConsentStatusDeclined,
                  ExternalAiConsentStatus.notAnswered =>
                    l10n.externalAiConsentStatusNotAnswered,
                  ExternalAiConsentStatus.reconsentRequired =>
                    l10n.externalAiConsentStatusReconsentRequired,
                  null => null,
                };

          return AppScaffold(
            title: l10n.externalAiConsentSettingsTitle,
            backButton: true,
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    l10n.externalAiConsentSettingsDescription,
                    style: Theme.of(context).textTheme.bodyLarge,
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SectionTitle(l10n.externalAiConsentStatusHeading),
                        if (state.statusLoadStatus == OperationStatus.loading)
                          const Center(child: CircularProgressIndicator())
                        else if (state.statusLoadStatus ==
                            OperationStatus.failure) ...[
                          InlineError(l10n.externalAiConsentSettingsLoadFailed),
                          TextButton(
                            onPressed: cubit.loadStatus,
                            child: Text(l10n.externalAiConsentSettingsRetry),
                          ),
                        ] else if (statusText case final String value)
                          Semantics(
                            liveRegion: true,
                            child: Text(
                              value,
                              style: Theme.of(context).textTheme.titleMedium,
                            ),
                          ),
                        if (state.saveStatus == OperationStatus.failure)
                          InlineError(l10n.externalAiConsentSaveFailed),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  OutlinedButton(
                    onPressed: isBusy
                        ? null
                        : () async {
                            await context.push<bool>(
                              '/external-ai-consent-review',
                            );
                            if (context.mounted) await cubit.loadStatus();
                          },
                    child: Text(l10n.externalAiConsentOpen),
                  ),
                  if (state.consentStatus == ExternalAiConsentStatus.accepted ||
                      withdrawalFailed) ...[
                    const SizedBox(height: 12),
                    OutlinedButton.icon(
                      onPressed: isBusy ? null : cubit.decline,
                      icon: const Icon(Icons.remove_moderator_outlined),
                      label: Text(l10n.externalAiConsentWithdraw),
                    ),
                  ],
                ],
              ),
            ),
          );
        },
      );
}
