import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/initial_settings/presentation/bloc/initial_settings_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:halolang/features/setting/presentation/widgets/occupation_dropdown.dart';
import 'package:halolang/features/setting/presentation/widgets/profile_form.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/l10n/app_localizations.dart';

class InitialSettingsScreen extends StatelessWidget {
  const InitialSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      BlocConsumer<InitialSettingsCubit, InitialSettingsState>(
        listenWhen: (previous, current) =>
            previous.status != current.status &&
            current.status == OperationStatus.success,
        listener: (context, state) =>
            context.read<StartupBloc>().add(const StartupEvent.stepCompleted()),
        builder: (context, state) =>
            BlocBuilder<EntitlementCubit, EntitlementState>(
              builder: (context, entitlement) {
                final l10n = AppLocalizations.of(context);
                final cubit = context.read<InitialSettingsCubit>();
                final isSaving = state.status == OperationStatus.loading;
                final unavailableLanguages = LearningLanguage.values
                    .where(
                      (language) => !canSelectPreferences(
                        entitlement.plan,
                        language,
                        ConversationMode.daily,
                      ),
                    )
                    .toSet();
                final unavailableModes = ConversationMode.values
                    .where(
                      (mode) => !canSelectPreferences(
                        entitlement.plan,
                        LearningLanguage.en,
                        mode,
                      ),
                    )
                    .toSet();
                return PopScope(
                  canPop: false,
                  child: ProfileForm(
                    initial: true,
                    name: state.name,
                    language: state.language,
                    mode: state.mode,
                    isSaving: isSaving,
                    nameError: state.nameHasError
                        ? l10n.initialSettingsNameError
                        : null,
                    saveError: state.failure == null
                        ? null
                        : state.failure == FailureKind.invalidInput
                        ? l10n.initialSettingsSelectionUnavailable
                        : l10n.startupSaveError,
                    unavailableLanguages: unavailableLanguages,
                    unavailableModes: unavailableModes,
                    onNameChanged: cubit.changeName,
                    onLanguageSelected: (language) {
                      if (unavailableLanguages.contains(language)) {
                        _showRestriction(context, entitlement.plan);
                      } else {
                        cubit.changeLanguage(language);
                      }
                    },
                    onModeSelected: (mode) {
                      if (unavailableModes.contains(mode)) {
                        _showRestriction(context, entitlement.plan);
                      } else {
                        cubit.changeMode(mode);
                      }
                    },
                    additionalDetails: AppCard(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          OccupationDropdown(
                            occupation: state.occupation,
                            enabled: !isSaving,
                            onChanged: cubit.changeOccupation,
                          ),
                          const SizedBox(height: 8),
                          Text(
                            l10n.occupationSelectNotice,
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                    selectionNotice: entitlement.plan == null
                        ? _EntitlementNotice(isSaving: isSaving)
                        : null,
                    onSubmit: () {
                      FocusScope.of(context).unfocus();
                      cubit.submit(
                        confirmedPlan: context
                            .read<EntitlementCubit>()
                            .state
                            .plan,
                      );
                    },
                  ),
                );
              },
            ),
      );
}

void _showRestriction(BuildContext context, Plan? plan) {
  final l10n = AppLocalizations.of(context);
  showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      content: Text(
        plan == null
            ? l10n.initialSettingsEntitlementUnknown
            : l10n.initialSettingsSelectionUnavailable,
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(l10n.startupClose),
        ),
      ],
    ),
  );
}

class _EntitlementNotice extends StatelessWidget {
  const _EntitlementNotice({required this.isSaving});

  final bool isSaving;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final entitlement = context.watch<EntitlementCubit>();
    final isLoading = entitlement.state.status == OperationStatus.loading;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          l10n.initialSettingsEntitlementUnknown,
          style: Theme.of(context).textTheme.bodySmall,
        ),
        TextButton(
          onPressed: isSaving || isLoading ? null : entitlement.refresh,
          child: Text(
            isLoading ? l10n.initialSettingsChecking : l10n.startupRetry,
          ),
        ),
      ],
    );
  }
}
