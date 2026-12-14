import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/presentation/occupation_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/chat/application/delete_chat_history_use_case.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/setting/presentation/bloc/profile_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:halolang/features/setting/presentation/widgets/profile_avatar.dart';
import 'package:halolang/features/setting/presentation/widgets/call_settings.dart';

class SettingScreen extends StatelessWidget {
  const SettingScreen({
    required this.deleteChatHistory,
    this.showContact = false,
    this.showLearningRecords = false,
    this.showCalls = false,
    super.key,
  });

  final DeleteChatHistoryUseCase deleteChatHistory;
  final bool showContact;
  final bool showLearningRecords;
  final bool showCalls;

  Future<void> _confirmChatHistoryDeletion(BuildContext context) async {
    final l10n = context.l10n;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.mockDeleteHistory),
        content: Text(
          deleteChatHistory.storesHistoryOnServer
              ? l10n.settingDeleteServerHistoryDetail
              : l10n.settingDeleteSessionHistoryDetail,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(l10n.settingDeleteHistoryConfirm),
          ),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;
    final String message;
    try {
      await deleteChatHistory();
      message = deleteChatHistory.storesHistoryOnServer
          ? l10n.settingServerHistoryDeleted
          : l10n.settingSessionHistoryDeleted;
    } on ChatApiException catch (failure) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            failure.kind == ChatFailureKind.authentication
                ? l10n.settingHistoryDeleteSignIn
                : l10n.settingHistoryDeleteFailed,
          ),
        ),
      );
      return;
    }
    if (!context.mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    onPopInvokedWithResult: (didPop, result) {
      if (!didPop) context.go('/home');
    },
    child: AppScaffold(
      title: context.l10n.mockSettings,
      showNavigation: true,
      showCallNavigation: showCalls,
      navigationIndex: 3,
      extendBody: true,
      child: BlocBuilder<ProfileCubit, ProfileState>(
        builder: (context, state) {
          final profile = state.original;
          final entitlement = context.watch<EntitlementCubit>().state.plan;
          Future<void> editProfile() async {
            await context.push('/setting/profile');
            if (context.mounted) context.read<ProfileCubit>().load();
          }

          return ListView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 120),
            children: [
              if (profile == null) ...[
                if (state.status == OperationStatus.failure) ...[
                  InlineError(context.l10n.startupLoadError),
                  TextButton(
                    onPressed: context.read<ProfileCubit>().load,
                    child: Text(context.l10n.startupRetry),
                  ),
                ] else
                  const Center(child: CircularProgressIndicator()),
              ] else ...[
                AppCard(
                  key: const ValueKey('setting-profile-card'),
                  padding: const EdgeInsets.all(12),
                  onTap: editProfile,
                  child: Row(
                    children: [
                      ProfileAvatar(
                        photo: state.originalPhoto,
                        onPressed: editProfile,
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: Text(
                          profile.displayName,
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                      ),
                    ],
                  ),
                ),
                if (state.photoFailure != null || state.failure != null)
                  InlineError(
                    state.photoFailure == FailureKind.invalidInput
                        ? context.l10n.settingPhotoError
                        : state.photoFailure != null
                        ? context.l10n.settingPhotoAccessError
                        : context.l10n.startupSaveError,
                  ),
                const SizedBox(height: 16),
                AppCard(
                  padding: EdgeInsets.zero,
                  child: Column(
                    children: [
                      _SettingTile(
                        icon: Icons.person_outline_rounded,
                        label: context.l10n.mockName,
                        value: profile.displayName,
                      ),
                      const Divider(indent: 16, endIndent: 16),
                      _SettingTile(
                        icon: Icons.public_rounded,
                        label: context.l10n.mockLanguage,
                        value: profile.learningLanguage.label(context.l10n),
                      ),
                      const Divider(indent: 16, endIndent: 16),
                      _SettingTile(
                        icon: Icons.work_outline_rounded,
                        label: context.l10n.mockOccupation,
                        value:
                            profile.occupation?.label(context.l10n) ??
                            context.l10n.settingNotSet,
                      ),
                      const Divider(indent: 16, endIndent: 16),
                      _SettingTile(
                        icon: Icons.cake_outlined,
                        label: context.l10n.mockBirthDate,
                        value: profile.birthDate == null
                            ? context.l10n.settingNotSet
                            : MaterialLocalizations.of(
                                context,
                              ).formatMediumDate(profile.birthDate!),
                      ),
                      const Divider(indent: 16, endIndent: 16),
                      _SettingTile(
                        icon: Icons.forum_outlined,
                        label: context.l10n.mockMode,
                        value: profile.conversationMode.label(context.l10n),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 16),
              AppCard(
                padding: EdgeInsets.zero,
                child: Column(
                  children: [
                    _SettingTile(
                      icon: Icons.workspace_premium_outlined,
                      label: context.l10n.mockSubscription,
                      value: switch (entitlement) {
                        Plan.free => context.l10n.mockFree,
                        Plan.standard => context.l10n.mockStandard,
                        Plan.premium => context.l10n.mockPremium,
                        null => context.l10n.chatServiceUnavailable,
                      },
                      onTap: () async {
                        await context.push('/setting/subscription');
                        if (context.mounted) {
                          context.read<EntitlementCubit>().refresh();
                        }
                      },
                    ),
                    const Divider(indent: 16, endIndent: 16),
                    if (showLearningRecords) ...[
                      _SettingTile(
                        icon: Icons.insights_outlined,
                        label: context.l10n.settingLearningRecords,
                        onTap: () => context.push('/setting/learning-records'),
                      ),
                      const Divider(indent: 16, endIndent: 16),
                    ],
                    _SettingTile(
                      icon: Icons.menu_book_outlined,
                      label: context.l10n.mockTutorial,
                      onTap: () => context.push('/setting/tutorial'),
                    ),
                  ],
                ),
              ),
              if (showCalls) const CallSettings(),
              SectionTitle(context.l10n.mockDataManagement),
              AppCard(
                padding: EdgeInsets.zero,
                child: Column(
                  children: [
                    _SettingTile(
                      icon: Icons.delete_outline_rounded,
                      label: context.l10n.mockDeleteHistory,
                      onTap: () => _confirmChatHistoryDeletion(context),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              if (showContact)
                AppCard(
                  padding: EdgeInsets.zero,
                  child: _SettingTile(
                    icon: Icons.mail_outline_rounded,
                    label: context.l10n.mockContact,
                    onTap: () => context.push('/setting/contact'),
                  ),
                ),
              SectionTitle(context.l10n.mockLegalSection),
              AppCard(
                padding: EdgeInsets.zero,
                child: Column(
                  children: [
                    _SettingTile(
                      icon: Icons.description_outlined,
                      label: context.l10n.mockTerms,
                      onTap: () => context.push('/setting/legal'),
                    ),
                    const Divider(indent: 16, endIndent: 16),
                    _SettingTile(
                      icon: Icons.shield_outlined,
                      label: context.l10n.mockPrivacy,
                      onTap: () => context.push('/setting/legal'),
                    ),
                    const Divider(indent: 16, endIndent: 16),
                    _SettingTile(
                      icon: Icons.receipt_long_outlined,
                      label: MaterialLocalizations.of(
                        context,
                      ).licensesPageTitle,
                      onTap: () => showLicensePage(
                        context: context,
                        applicationName: context.l10n.appTitle,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    ),
  );
}

class _SettingTile extends StatelessWidget {
  const _SettingTile({
    required this.icon,
    required this.label,
    this.onTap,
    this.value,
  });

  final IconData icon;
  final String label;
  final String? value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => ListTile(
    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
    leading: Icon(icon, color: Theme.of(context).colorScheme.primary),
    title: Wrap(
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: 12,
      runSpacing: 6,
      children: [
        Text(label),
        if (value case final String text)
          Text(
            text,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: Theme.of(context).colorScheme.primary,
            ),
          ),
      ],
    ),
    trailing: onTap == null ? null : const Icon(Icons.chevron_right_rounded),
    onTap: onTap,
  );
}
