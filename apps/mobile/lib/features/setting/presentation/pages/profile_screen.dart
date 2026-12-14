import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/profile_cubit.dart';
import 'package:halolang/features/setting/presentation/widgets/profile_form.dart';
import 'package:halolang/features/setting/presentation/widgets/profile_avatar.dart';
import 'package:halolang/features/setting/presentation/widgets/personal_details.dart';
import 'package:halolang/features/setting/presentation/widgets/select_profile_photo.dart';

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  void _close(BuildContext context) {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/setting');
    }
  }

  Future<void> _leave(BuildContext context) async {
    final state = context.read<ProfileCubit>().state;
    if (state.isSaving || state.isPickingPhoto) return;
    if (state.original != state.draft ||
        state.originalPhoto != state.draftPhoto) {
      final discard = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          content: Text(dialogContext.l10n.settingDiscardChanges),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: Text(dialogContext.l10n.startupClose),
            ),
            TextButton(
              onPressed: () => Navigator.pop(dialogContext, true),
              child: Text(dialogContext.l10n.settingDiscard),
            ),
          ],
        ),
      );
      if (discard != true) return;
    }
    if (context.mounted) _close(context);
  }

  @override
  Widget build(
    BuildContext context,
  ) => BlocConsumer<ProfileCubit, ProfileState>(
    listenWhen: (previous, current) => !previous.saved && current.saved,
    listener: (context, state) => _close(context),
    builder: (context, state) {
      final draft = state.draft;
      if (draft == null) {
        return AppScaffold(
          title: context.l10n.mockProfile,
          backButton: true,
          child: state.status == OperationStatus.failure
              ? Column(
                  children: [
                    InlineError(context.l10n.startupLoadError),
                    TextButton(
                      onPressed: () =>
                          context.read<ProfileCubit>().load(recoverPhoto: true),
                      child: Text(context.l10n.startupRetry),
                    ),
                  ],
                )
              : const Center(child: CircularProgressIndicator()),
        );
      }
      final plan = context.watch<EntitlementCubit>().state.plan;
      final languages = LearningLanguage.values
          .where(
            (language) =>
                !canSelectPreferences(plan, language, ConversationMode.daily),
          )
          .toSet();
      final modes = ConversationMode.values
          .where(
            (mode) => !canSelectPreferences(plan, LearningLanguage.en, mode),
          )
          .toSet();
      final cubit = context.read<ProfileCubit>();
      Future<void> selectPhoto() async {
        final source = await selectProfilePhoto(context);
        if (source != null && context.mounted) await cubit.selectPhoto(source);
      }

      void restricted() {
        showDialog<void>(
          context: context,
          builder: (context) => AlertDialog(
            content: Text(
              plan == null
                  ? context.l10n.initialSettingsEntitlementUnknown
                  : context.l10n.initialSettingsSelectionUnavailable,
            ),
            actions: [
              if (plan != null)
                TextButton(
                  onPressed: () {
                    Navigator.pop(context);
                    context.push('/setting/subscription');
                  },
                  child: Text(context.l10n.mockSubscription),
                )
              else
                TextButton(
                  onPressed: () {
                    Navigator.pop(context);
                    context.read<EntitlementCubit>().refresh();
                  },
                  child: Text(context.l10n.startupRetry),
                ),
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: Text(context.l10n.startupClose),
              ),
            ],
          ),
        );
      }

      return PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, result) {
          if (!didPop) _leave(context);
        },
        child: ProfileForm(
          name: draft.displayName,
          language: draft.learningLanguage,
          mode: draft.conversationMode,
          isSaving: state.isSaving || state.isPickingPhoto,
          profileAvatar: ProfileAvatar(
            size: CompactLayout.isEnabled(context) ? 56 : 100,
            photo: state.draftPhoto,
            onPressed: state.isSaving || state.isPickingPhoto
                ? null
                : selectPhoto,
          ),
          personalDetails: PersonalDetails(
            occupation: draft.occupation,
            birthDate: draft.birthDate,
            enabled: !state.isSaving && !state.isPickingPhoto,
            onOccupationChanged: (occupation) => cubit.update((
              displayName: draft.displayName,
              learningLanguage: draft.learningLanguage,
              conversationMode: draft.conversationMode,
              occupation: occupation,
              birthDate: draft.birthDate,
            )),
            onBirthDateChanged: (birthDate) => cubit.update((
              displayName: draft.displayName,
              learningLanguage: draft.learningLanguage,
              conversationMode: draft.conversationMode,
              occupation: draft.occupation,
              birthDate: birthDate,
            )),
          ),
          nameError: isValidDisplayName(draft.displayName)
              ? null
              : context.l10n.initialSettingsNameError,
          saveError: switch (state.failure) {
            null => null,
            FailureKind.invalidInput =>
              context.l10n.initialSettingsSelectionUnavailable,
            _ => context.l10n.startupSaveError,
          },
          unavailableLanguages: languages,
          unavailableModes: modes,
          selectionNotice: Column(
            children: [
              if (state.draftPhoto != null)
                TextButton(
                  onPressed: state.isSaving || state.isPickingPhoto
                      ? null
                      : cubit.removePhoto,
                  child: Text(context.l10n.settingPhotoRemove),
                ),
              if (state.photoFailure != null)
                InlineError(
                  state.photoFailure == FailureKind.invalidInput
                      ? context.l10n.settingPhotoError
                      : context.l10n.settingPhotoAccessError,
                ),
              if (plan == null) ...[
                Text(context.l10n.initialSettingsEntitlementUnknown),
                TextButton(
                  onPressed: state.isSaving || state.isPickingPhoto
                      ? null
                      : context.read<EntitlementCubit>().refresh,
                  child: Text(context.l10n.startupRetry),
                ),
              ],
            ],
          ),
          onBack: () => _leave(context),
          onNameChanged: (name) => cubit.update((
            displayName: name,
            learningLanguage: draft.learningLanguage,
            conversationMode: draft.conversationMode,
            occupation: draft.occupation,
            birthDate: draft.birthDate,
          )),
          onLanguageSelected: (language) {
            if (languages.contains(language) &&
                language != state.original?.learningLanguage) {
              restricted();
            } else {
              cubit.update((
                displayName: draft.displayName,
                learningLanguage: language,
                conversationMode: draft.conversationMode,
                occupation: draft.occupation,
                birthDate: draft.birthDate,
              ));
            }
          },
          onModeSelected: (mode) {
            if (modes.contains(mode) &&
                mode != state.original?.conversationMode) {
              restricted();
            } else {
              cubit.update((
                displayName: draft.displayName,
                learningLanguage: draft.learningLanguage,
                conversationMode: mode,
                occupation: draft.occupation,
                birthDate: draft.birthDate,
              ));
            }
          },
          onSubmit:
              state.isSaving ||
                  state.isPickingPhoto ||
                  (draft == state.original &&
                      state.draftPhoto == state.originalPhoto) ||
                  !isValidDisplayName(draft.displayName)
              ? null
              : () => cubit.save(plan),
        ),
      );
    },
  );
}
