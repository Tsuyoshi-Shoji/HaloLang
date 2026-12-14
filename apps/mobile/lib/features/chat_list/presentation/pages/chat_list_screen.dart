import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_components.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/presentation/widgets/chat_ai_avatar.dart';
import 'package:halolang/features/chat_list/application/chat_list_cubit.dart';
import 'package:halolang/features/chat_list/application/chat_list_state.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:intl/intl.dart' as intl;

class ChatListScreen extends StatelessWidget {
  const ChatListScreen({this.showCalls = false, super.key});

  final bool showCalls;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final cubit = context.read<ChatListCubit>();
    return BlocBuilder<ChatListCubit, ChatListState>(
      builder: (context, state) => AppScaffold(
        title: l10n.mockChat,
        headerIcon: Icons.chat_rounded,
        homeButton: true,
        showNavigation: true,
        showCallNavigation: showCalls,
        navigationIndex: 0,
        floatingActionButton: FloatingActionButton(
          tooltip: l10n.mockNewChat,
          onPressed: () => context.push('/chats/new'),
          child: const Icon(Icons.add_comment_outlined),
        ),
        child: Column(
          children: [
            if (state.canFilterByMode)
              _ChatFilters(
                selected: state.filter,
                onSelected: context.read<ChatListCubit>().selectFilter,
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    Icons.info_outline_rounded,
                    size: 18,
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      cubit.storesHistoryOnServer
                          ? l10n.chatHistorySavedOnServer
                          : l10n.chatNotSaved,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ),
                  if (cubit.storesHistoryOnServer)
                    IconButton(
                      tooltip: l10n.chatHistoryRefresh,
                      onPressed: state.loadStatus == ChatListLoadStatus.loading
                          ? null
                          : cubit.refresh,
                      icon: const Icon(Icons.refresh),
                    ),
                ],
              ),
            ),
            Expanded(
              child: switch (state.loadStatus) {
                ChatListLoadStatus.loading => const Center(
                  child: CircularProgressIndicator(),
                ),
                ChatListLoadStatus.ready => _ConversationList(
                  conversations: state.filteredConversations,
                  isFiltered: state.filter != null,
                ),
                ChatListLoadStatus.failure => Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(l10n.chatHistoryLoadError),
                      TextButton(
                        onPressed: cubit.refresh,
                        child: Text(l10n.chatRetry),
                      ),
                    ],
                  ),
                ),
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _ChatFilters extends StatelessWidget {
  const _ChatFilters({required this.selected, required this.onSelected});

  final ConversationMode? selected;
  final ValueChanged<ConversationMode?> onSelected;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 4, 12, 0),
      child: Row(
        children: [
          _ChatFilterChip(
            label: l10n.mockAll,
            selected: selected == null,
            onSelected: () => onSelected(null),
          ),
          _ChatFilterChip(
            icon: ConversationMode.daily.icon,
            label: l10n.mockDaily,
            selected: selected == ConversationMode.daily,
            onSelected: () => onSelected(ConversationMode.daily),
          ),
          _ChatFilterChip(
            icon: ConversationMode.business.icon,
            label: l10n.mockBusiness,
            selected: selected == ConversationMode.business,
            onSelected: () => onSelected(ConversationMode.business),
          ),
        ],
      ),
    );
  }
}

class _ChatFilterChip extends StatelessWidget {
  const _ChatFilterChip({
    required this.label,
    required this.selected,
    required this.onSelected,
    this.icon,
  });

  final String label;
  final bool selected;
  final VoidCallback onSelected;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: ChoiceChip(
          avatar: icon == null ? null : Icon(icon, size: 18),
          label: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
          selected: selected,
          onSelected: (_) => onSelected(),
          selectedColor: colors.primaryContainer,
          labelStyle: TextStyle(
            color: selected ? colors.onPrimaryContainer : colors.onSurface,
            fontWeight: selected ? FontWeight.w600 : FontWeight.normal,
          ),
          side: BorderSide(color: selected ? colors.primary : colors.outline),
          showCheckmark: false,
        ),
      ),
    );
  }
}

class _ConversationList extends StatelessWidget {
  const _ConversationList({
    required this.conversations,
    required this.isFiltered,
  });

  final List<ChatConversation> conversations;
  final bool isFiltered;

  @override
  Widget build(BuildContext context) {
    if (conversations.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.chat_bubble_outline_rounded,
                size: 48,
                color: Theme.of(context).colorScheme.primary,
              ),
              const SizedBox(height: 12),
              Text(
                isFiltered
                    ? AppLocalizations.of(context).chatListNoMatches
                    : AppLocalizations.of(context).chatListEmpty,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: () => context.push('/chats/new'),
                icon: const Icon(Icons.add_comment_outlined),
                label: Text(AppLocalizations.of(context).mockNewChat),
              ),
            ],
          ),
        ),
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 96),
      itemCount: conversations.length,
      separatorBuilder: (context, index) => const Divider(height: 1),
      itemBuilder: (context, index) =>
          _ConversationTile(conversation: conversations[index]),
    );
  }
}

class _ConversationTile extends StatelessWidget {
  const _ConversationTile({required this.conversation});

  final ChatConversation conversation;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final latestMessage = conversation.latestMessage;
    final voiceLabel = switch (conversation.voiceType) {
      ChatVoiceType.male => l10n.mockMaleVoice,
      ChatVoiceType.female => l10n.mockFemaleVoice,
    };
    final updatedAt = conversation.updatedAt.toLocal();
    final now = DateTime.now();
    final dateLabel = DateUtils.isSameDay(updatedAt, now)
        ? intl.DateFormat.Hm(l10n.localeName).format(updatedAt)
        : updatedAt.year == now.year
        ? intl.DateFormat.MMMd(l10n.localeName).format(updatedAt)
        : intl.DateFormat.yMMMd(l10n.localeName).format(updatedAt);

    return ListTile(
      contentPadding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
      leading: ChatAiAvatar(
        learningLanguage: conversation.learningLanguage,
        voiceType: conversation.voiceType,
        conversationMode: conversation.conversationMode,
        size: 52,
      ),
      title: Text(
        '$voiceLabel · ${l10n.mockAI}',
        style: const TextStyle(fontWeight: FontWeight.w700),
      ),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SizedBox(height: 3),
          Row(
            children: [
              Text(conversation.learningLanguage.flag),
              const SizedBox(width: 5),
              Flexible(
                child: Text(
                  conversation.learningLanguage.label(l10n),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              const SizedBox(width: 8),
              Icon(
                conversation.conversationMode.icon,
                size: 16,
                color: Theme.of(context).colorScheme.primary,
              ),
              const SizedBox(width: 3),
              Flexible(
                child: Text(
                  conversation.conversationMode.label(l10n),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: Theme.of(context).colorScheme.primary,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 5),
          Text(
            conversation.preview ??
                latestMessage?.text ??
                l10n.chatListNoMessages,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
      trailing: Text(dateLabel, style: Theme.of(context).textTheme.labelSmall),
      onTap: () => context.push('/chats/${conversation.id}'),
    );
  }
}
