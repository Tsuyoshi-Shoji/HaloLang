import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:halolang/l10n/app_localizations.dart';

/// 外部 AI 処理の告知と一括同意の画面。
///
/// 起動時は回答（同意・拒否）を保存して次の起動ステップへ進む。
/// [review] のときはチャット・通話から開き、同意したかどうかを返して閉じる。
class ExternalAiConsentScreen extends StatelessWidget {
  const ExternalAiConsentScreen({this.review = false, super.key});

  final bool review;

  @override
  Widget build(BuildContext context) =>
      BlocConsumer<ExternalAiConsentCubit, ExternalAiConsentState>(
        listenWhen: (previous, current) =>
            previous.saveStatus != current.saveStatus &&
            current.saveStatus == OperationStatus.success,
        listener: (context, state) {
          if (review) {
            context.pop(state.decision == ExternalAiConsentDecision.accepted);
          } else {
            context.read<StartupBloc>().add(const StartupEvent.stepCompleted());
          }
        },
        builder: (context, state) {
          final l10n = AppLocalizations.of(context);
          final compact = CompactLayout.isEnabled(context);
          final isSaving = state.saveStatus == OperationStatus.loading;
          final cubit = context.read<ExternalAiConsentCubit>();
          return PopScope(
            canPop: review && !isSaving,
            child: AppScaffold(
              title: review ? l10n.externalAiConsentTitle : null,
              backButton: review,
              child: Padding(
                padding: EdgeInsets.all(compact ? 16 : 24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (!review) ...[
                      Text(
                        l10n.externalAiConsentTitle,
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                      SizedBox(height: compact ? 12 : 24),
                    ],
                    Expanded(
                      child: AppCard(
                        padding: EdgeInsets.all(compact ? 12 : 20),
                        child: SingleChildScrollView(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                l10n.externalAiConsentDraftNotice,
                                style: TextStyle(
                                  color: Theme.of(context).colorScheme.primary,
                                ),
                              ),
                              const SizedBox(height: 12),
                              Text(l10n.externalAiConsentIntro),
                              const SizedBox(height: 12),
                              Text(l10n.externalAiConsentSessionNotice),
                              SectionTitle(l10n.externalAiConsentChatTitle),
                              Text(l10n.externalAiConsentChatBody),
                              SectionTitle(l10n.externalAiConsentCallTitle),
                              Text(l10n.externalAiConsentCallBody),
                              SectionTitle(l10n.externalAiConsentFeedbackTitle),
                              Text(l10n.externalAiConsentFeedbackBody),
                              SectionTitle(l10n.externalAiConsentHandlingTitle),
                              Text(l10n.externalAiConsentHandlingBody),
                              SectionTitle(l10n.externalAiConsentDeclineTitle),
                              Text(l10n.externalAiConsentDeclineBody),
                            ],
                          ),
                        ),
                      ),
                    ),
                    if (state.saveStatus == OperationStatus.failure)
                      InlineError(l10n.externalAiConsentSaveFailed),
                    SizedBox(height: compact ? 12 : 24),
                    PrimaryActionButton(
                      label: l10n.externalAiConsentAccept,
                      isSaving:
                          isSaving &&
                          state.decision == ExternalAiConsentDecision.accepted,
                      onPressed: isSaving ? null : cubit.accept,
                    ),
                    TextButton(
                      onPressed: isSaving
                          ? null
                          : review
                          ? () => context.pop(false)
                          : cubit.decline,
                      child: Text(
                        review
                            ? l10n.externalAiConsentClose
                            : l10n.externalAiConsentDecline,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      );
}
