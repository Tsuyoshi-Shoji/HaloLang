import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_components.dart';
import 'package:halolang/features/call_list/application/call_list_cubit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/l10n/app_localizations.dart';

class CallListScreen extends StatelessWidget {
  const CallListScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) context.go('/home');
      },
      child: AppScaffold(
        title: l10n.mockCalls,
        headerIcon: Icons.call_rounded,
        homeButton: true,
        showNavigation: true,
        navigationIndex: 1,
        child: BlocBuilder<CallListCubit, CallListState>(
          builder: (context, state) => switch (state.status) {
            CallListStatus.initial || CallListStatus.loading => const Center(
              child: CircularProgressIndicator(),
            ),
            CallListStatus.profileFailure => _LoadError(
              message: l10n.callListProfileError,
              onRetry: context.read<CallListCubit>().load,
            ),
            CallListStatus.ready => _CallList(state: state),
          },
        ),
      ),
    );
  }
}

class _LoadError extends StatelessWidget {
  const _LoadError({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(message, textAlign: TextAlign.center),
          const SizedBox(height: 12),
          OutlinedButton(
            onPressed: onRetry,
            child: Text(AppLocalizations.of(context).startupRetry),
          ),
        ],
      ),
    ),
  );
}

class _CallList extends StatelessWidget {
  const _CallList({required this.state});

  final CallListState state;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final profile = state.profile;
    if (profile == null) {
      return _LoadError(
        message: l10n.callListProfileError,
        onRetry: context.read<CallListCubit>().load,
      );
    }
    final plan = state.plan;
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Row(
            children: [
              for (final mode in ConversationMode.values)
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    child: ChoiceChip(
                      avatar: Icon(mode.icon, size: 18),
                      label: Text(
                        mode.label(l10n),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      selected: state.mode == mode,
                      onSelected: (_) {
                        if (mode == ConversationMode.business &&
                            !state.canStartCall) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                plan == null
                                    ? l10n.callListEntitlementError
                                    : l10n.callListFreeRestriction,
                              ),
                            ),
                          );
                        } else {
                          context.read<CallListCubit>().selectMode(mode);
                        }
                      },
                      showCheckmark: false,
                    ),
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
            children: [
              Text(
                '${profile.learningLanguage.flag} '
                '${profile.learningLanguage.label(l10n)} · ${l10n.mockAI}',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              if (state.canStartCall)
                for (final voice in CallVoiceType.values)
                  ListTile(
                    leading: const CircleAvatar(
                      child: Icon(Icons.smart_toy_outlined),
                    ),
                    title: Text(switch (voice) {
                      CallVoiceType.male => l10n.mockMaleVoice,
                      CallVoiceType.female => l10n.mockFemaleVoice,
                    }),
                    subtitle: Text(l10n.mockVoiceDescription),
                    trailing: IconButton.filledTonal(
                      tooltip: l10n.mockStartCall,
                      onPressed: () => context.push(
                        '/calls/selected',
                        extra: (mode: state.mode, voice: voice),
                      ),
                      icon: const Icon(Icons.call_outlined),
                    ),
                  ),
              const Divider(),
              const SizedBox(height: 16),
              Card(
                child: ListTile(
                  leading: const CircleAvatar(child: Icon(Icons.shuffle)),
                  title: Text(l10n.mockRandomCall),
                  subtitle: Text(l10n.mockRandomDescription),
                  trailing: const Icon(Icons.chevron_right),
                  enabled: false,
                ),
              ),
              const SizedBox(height: 16),
              if (!state.canStartCall)
                Text(
                  plan == null
                      ? l10n.callListEntitlementError
                      : l10n.callListFreeRestriction,
                ),
              if (plan == null)
                TextButton(
                  onPressed: context.read<CallListCubit>().load,
                  child: Text(l10n.startupRetry),
                ),
              if (!hasPremiumSubscription(plan))
                TextButton(
                  onPressed: () => context.push('/setting/subscription'),
                  child: Text(l10n.mockSubscription),
                ),
              TextButton(
                onPressed: () => context.push('/setting/profile'),
                child: Text(l10n.callListOpenSettings),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
