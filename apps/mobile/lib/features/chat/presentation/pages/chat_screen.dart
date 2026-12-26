import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/occupation_presentation.dart';
import 'package:halolang/features/chat/domain/ai_response_report.dart';
import 'package:halolang/features/chat/application/chat_cubit.dart';
import 'package:halolang/features/chat/application/chat_state.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/presentation/widgets/chat_ai_avatar.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/occupation_learning/presentation/scene_display_language.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:intl/intl.dart' as intl;

class ChatScreen extends StatefulWidget {
  const ChatScreen({
    this.storesContextOnServer = false,
    this.showFeedback = false,
    this.reportResponse,
    super.key,
  });

  final bool storesContextOnServer;
  final bool showFeedback;
  final Future<void> Function(String, AiReportReason)? reportResponse;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _reportedResponses = <String>{};
  bool _isReporting = false;
  final _messageController = TextEditingController();
  final _messageFocus = FocusNode();
  final _scrollController = ScrollController();
  bool _hasAcceptedDataSharing = false;
  bool _isShowingDataSharing = false;
  bool _hasAcceptedScenarioNotice = false;
  bool _isShowingScenarioNotice = false;

  @override
  void dispose() {
    _messageController.dispose();
    _messageFocus.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => BlocBuilder<ChatCubit, ChatState>(
    builder: (context, state) {
      return Scaffold(
        body: SafeArea(
          child: Column(
            children: [
              _ChatHeader(
                state: state,
                storesContextOnServer: widget.storesContextOnServer,
                showFeedback:
                    widget.showFeedback &&
                    state.messages.any(
                      (message) => message.generationRequestId != null,
                    ),
              ),
              const Divider(height: 1),
              if (state.loadStatus == ChatLoadStatus.ready)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                  child: Row(
                    children: [
                      Icon(
                        Icons.info_outline_rounded,
                        size: 18,
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          widget.storesContextOnServer
                              ? AppLocalizations.of(
                                  context,
                                ).chatHistorySavedOnServer
                              : AppLocalizations.of(context).chatNotSaved,
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ),
                    ],
                  ),
                ),
              if (state.canSelectVoice)
                _ChatVoicePicker(selected: state.voiceType),
              if (state.loadStatus == ChatLoadStatus.ready &&
                  (state.canSelectScenario || state.scenario != null))
                _ChatScenarioPanel(state: state),
              Expanded(
                child: switch (state.loadStatus) {
                  ChatLoadStatus.loading => const Center(
                    child: CircularProgressIndicator(),
                  ),
                  ChatLoadStatus.failure => _ProfileLoadFailure(
                    failure: state.failure,
                    onRetry: context.read<ChatCubit>().retryProfileLoad,
                  ),
                  ChatLoadStatus.ready => _ChatMessages(
                    state: state,
                    scrollController: _scrollController,
                    onRetry: state.canSend ? _retryMessage : null,
                    onReport: widget.reportResponse != null && !_isReporting
                        ? _reportResponse
                        : null,
                    reportedResponses: _reportedResponses,
                  ),
                },
              ),
              if (state.failure != null &&
                  state.loadStatus == ChatLoadStatus.ready)
                _FailureNotice(
                  failure: state.failure,
                  hasScenario: state.scenario != null,
                ),
              if (state.loadStatus == ChatLoadStatus.ready && !state.canSend)
                Padding(
                  padding: const EdgeInsets.all(16),
                  child: Text(
                    AppLocalizations.of(context).chatPaidPlanRequired,
                  ),
                ),
              if (state.loadStatus == ChatLoadStatus.ready && state.canSend)
                _MessageComposer(
                  controller: _messageController,
                  focusNode: _messageFocus,
                  isGenerating: state.isGenerating,
                  onSend: _sendMessage,
                ),
            ],
          ),
        ),
      );
    },
  );

  Future<bool> _confirmDataSharing() async {
    if (_hasAcceptedDataSharing) return true;
    if (_isShowingDataSharing) return false;
    _isShowingDataSharing = true;
    final l10n = AppLocalizations.of(context);
    try {
      final consent = context.read<ChatCubit>().dataConsent;
      if (consent == null) {
        _showReportNotice(l10n.chatUnknownError);
        return false;
      }
      final result = await consent.isAccepted(
        storesContextOnServer: widget.storesContextOnServer,
      );
      if (!mounted) return false;
      if (result case Success(value: true)) return true;
      if (result case Failure()) {
        _showReportNotice(l10n.chatUnknownError);
        return false;
      }
      final accepted = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          scrollable: true,
          title: Text(l10n.chatDataSharingTitle),
          content: Text(
            widget.storesContextOnServer
                ? l10n.chatServerDataSharingDetail
                : l10n.chatDataSharingDetail,
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(l10n.chatDataSharingAccept),
            ),
          ],
        ),
      );
      if (accepted != true || !mounted) return false;
      final saveResult = await consent.accept(
        storesContextOnServer: widget.storesContextOnServer,
      );
      if (!mounted) return false;
      if (saveResult case Failure()) {
        _showReportNotice(l10n.chatUnknownError);
        return false;
      }
      _hasAcceptedDataSharing = true;
      return _hasAcceptedDataSharing;
    } finally {
      _isShowingDataSharing = false;
    }
  }

  /// 場面付き会話の初回だけ、入力内容と学習記録の注意を表示する。
  Future<bool> _confirmScenarioNotice() async {
    final cubit = context.read<ChatCubit>();
    if (cubit.state.scenario == null || _hasAcceptedScenarioNotice) {
      return true;
    }
    if (_isShowingScenarioNotice) return false;
    _isShowingScenarioNotice = true;
    final l10n = AppLocalizations.of(context);
    try {
      final consent = cubit.dataConsent;
      if (consent == null) {
        _showReportNotice(l10n.chatUnknownError);
        return false;
      }
      final result = await consent.isScenarioNoticeAccepted();
      if (!mounted) return false;
      if (result case Success(value: true)) {
        _hasAcceptedScenarioNotice = true;
        return true;
      }
      if (result case Failure()) {
        _showReportNotice(l10n.chatUnknownError);
        return false;
      }
      final accepted = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          scrollable: true,
          title: Text(l10n.chatScenarioNoticeTitle),
          content: Text(l10n.chatScenarioNoticeDetail),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(l10n.chatScenarioNoticeAccept),
            ),
          ],
        ),
      );
      if (accepted != true || !mounted) return false;
      final saveResult = await consent.acceptScenarioNotice();
      if (!mounted) return false;
      if (saveResult case Failure()) {
        _showReportNotice(l10n.chatUnknownError);
        return false;
      }
      _hasAcceptedScenarioNotice = true;
      return true;
    } finally {
      _isShowingScenarioNotice = false;
    }
  }

  Future<bool> _confirmBeforeSending() async {
    if (!await _confirmDataSharing() || !mounted) return false;
    return _confirmScenarioNotice();
  }

  Future<void> _sendMessage() async {
    if (!await _confirmBeforeSending() || !mounted) return;
    final text = _messageController.text;
    final cubit = context.read<ChatCubit>();
    if (text.trim().runes.length > maxChatMessageCodePoints) {
      await cubit.sendMessage(text);
      return;
    }
    _messageController.clear();
    _messageFocus.unfocus();
    final sending = cubit.sendMessage(text);
    _scrollToLatest();
    await sending;
  }

  Future<void> _retryMessage(String messageId) async {
    if (!await _confirmBeforeSending() || !mounted) return;
    await context.read<ChatCubit>().retryMessage(messageId);
  }

  Future<void> _reportResponse(String requestId) async {
    final report = widget.reportResponse;
    if (report == null || _isReporting) return;
    setState(() => _isReporting = true);
    final l10n = AppLocalizations.of(context);
    try {
      final reason = await showDialog<AiReportReason>(
        context: context,
        builder: (context) => SimpleDialog(
          title: Text(l10n.aiReportTitle),
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 0, 24, 12),
              child: Text(l10n.aiReportDetail),
            ),
            for (final reason in AiReportReason.values)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, reason),
                child: Text(switch (reason) {
                  AiReportReason.harmful => l10n.aiReportHarmful,
                  AiReportReason.sexual => l10n.aiReportSexual,
                  AiReportReason.hate => l10n.aiReportHate,
                  AiReportReason.other => l10n.aiReportOther,
                }),
              ),
          ],
        ),
      );
      if (reason == null || !mounted) return;
      await report(requestId, reason);
      if (!mounted) return;
      _reportedResponses.add(requestId);
      _showReportNotice(l10n.aiReportAccepted);
    } on AiReportFailure catch (failure) {
      if (!mounted) return;
      _showReportNotice(
        failure == AiReportFailure.responseNotFound
            ? l10n.aiReportExpired
            : l10n.aiReportFailed,
      );
    } finally {
      if (mounted) setState(() => _isReporting = false);
    }
  }

  void _showReportNotice(String text) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  void _scrollToLatest() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          0,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      }
    });
  }
}

class _ChatVoicePicker extends StatelessWidget {
  const _ChatVoicePicker({required this.selected});

  final ChatVoiceType? selected;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Wrap(
      spacing: 8,
      children: [
        for (final voice in ChatVoiceType.values)
          ChoiceChip(
            label: Text(switch (voice) {
              ChatVoiceType.male => l10n.mockMaleVoice,
              ChatVoiceType.female => l10n.mockFemaleVoice,
            }),
            selected: voice == selected,
            onSelected: (_) => context.read<ChatCubit>().selectVoice(voice),
          ),
      ],
    );
  }
}

/// 職業別シナリオの場面選択と場面カード。
class _ChatScenarioPanel extends StatelessWidget {
  const _ChatScenarioPanel({required this.state});

  final ChatState state;

  Future<void> _pickScene(BuildContext context) async {
    final l10n = AppLocalizations.of(context);
    final cubit = context.read<ChatCubit>();
    final catalog = state.sceneCatalog;
    if (catalog == null) return;
    final language = sceneDisplayLanguageOf(context);
    final selection = await showModalBottomSheet<_SceneSelection>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: Text(
                l10n.chatScenarioPickerTitle,
                style: Theme.of(context).textTheme.titleMedium,
              ),
            ),
            ListTile(
              leading: const Icon(Icons.shuffle_rounded),
              title: Text(l10n.chatScenarioRandom),
              onTap: () =>
                  Navigator.pop(context, const _SceneSelection.random()),
            ),
            ListTile(
              leading: const Icon(Icons.chat_bubble_outline_rounded),
              title: Text(l10n.chatScenarioNone),
              selected: state.scenario == null,
              onTap: () => Navigator.pop(context, const _SceneSelection.none()),
            ),
            const Divider(),
            for (final scene in catalog.scenes)
              ListTile(
                leading: const Icon(Icons.work_outline_rounded),
                title: Text(scene.displayFor(language).title),
                subtitle: Text(
                  l10n.chatScenarioCounterpart(
                    scene.displayFor(language).counterpart,
                  ),
                ),
                selected: state.scenario?.sceneId == scene.sceneId,
                onTap: () => Navigator.pop(context, _SceneSelection(scene)),
              ),
          ],
        ),
      ),
    );
    if (selection == null) return;
    if (selection.isRandom) {
      cubit.selectRandomScene();
    } else {
      cubit.selectScene(selection.scene);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final display = state.selectedScene?.displayFor(
      sceneDisplayLanguageOf(context),
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (state.scenario != null)
            Card(
              margin: EdgeInsets.zero,
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      display?.title ?? state.scenario!.occupation.label(l10n),
                      style: theme.textTheme.titleSmall,
                    ),
                    if (display != null) ...[
                      const SizedBox(height: 4),
                      Text(l10n.chatScenarioCounterpart(display.counterpart)),
                      Text(l10n.chatScenarioGoal(display.goal)),
                    ],
                    const SizedBox(height: 4),
                    Text(
                      l10n.chatScenarioDisclaimer,
                      style: theme.textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
            ),
          if (state.canSelectScenario)
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                onPressed: () => _pickScene(context),
                icon: const Icon(Icons.work_outline_rounded),
                label: Text(l10n.chatScenarioPick),
              ),
            ),
        ],
      ),
    );
  }
}

class _SceneSelection {
  const _SceneSelection(OccupationScene this.scene) : isRandom = false;
  const _SceneSelection.random() : scene = null, isRandom = true;
  const _SceneSelection.none() : scene = null, isRandom = false;

  final OccupationScene? scene;
  final bool isRandom;
}

enum _ChatMenu { delete, feedback }

class _ChatHeader extends StatelessWidget {
  const _ChatHeader({
    required this.state,
    required this.storesContextOnServer,
    required this.showFeedback,
  });

  final ChatState state;
  final bool storesContextOnServer;
  final bool showFeedback;

  Future<void> _confirmDeletion(BuildContext context) async {
    final l10n = AppLocalizations.of(context);
    final cubit = context.read<ChatCubit>();
    final shouldDelete = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.mockDeleteConversation),
        content: Text(
          storesContextOnServer
              ? l10n.chatServerDeleteConfirmation
              : l10n.chatDeleteConfirmation,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(l10n.mockDeleteConversation),
          ),
        ],
      ),
    );
    if (shouldDelete != true || !context.mounted) return;
    final deleted = await cubit.deleteConversation();
    if (!context.mounted) return;
    if (deleted) {
      context.go('/chats');
    } else {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(l10n.chatDeleteFailed)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final language = state.learningLanguage;
    final mode = state.conversationMode;
    return SizedBox(
      height: 64,
      child: Row(
        children: [
          IconButton(
            tooltip: l10n.mockBack,
            onPressed: () => context.pop(),
            icon: const Icon(Icons.arrow_back_rounded),
          ),
          if (language != null && mode != null)
            ChatAiAvatar(
              learningLanguage: language,
              voiceType: state.voiceType ?? ChatVoiceType.male,
              conversationMode: mode,
              size: 40,
            )
          else
            const CircleAvatar(child: Icon(Icons.smart_toy_outlined)),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  l10n.mockAI,
                  style: Theme.of(
                    context,
                  ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                ),
                Text(
                  language == null || mode == null
                      ? ''
                      : '${language.label(l10n)} · ${mode.label(l10n)}',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ),
          ),
          if (state.loadStatus == ChatLoadStatus.ready)
            PopupMenuButton<_ChatMenu>(
              tooltip: l10n.mockMore,
              enabled: !state.isGenerating,
              onSelected: (action) {
                switch (action) {
                  case _ChatMenu.delete:
                    _confirmDeletion(context);
                  case _ChatMenu.feedback:
                    context.push('/chats/${state.conversationId}/feedback');
                }
              },
              itemBuilder: (context) => [
                if (showFeedback)
                  PopupMenuItem(
                    value: _ChatMenu.feedback,
                    child: Text(l10n.mockFeedback),
                  ),
                PopupMenuItem(
                  value: _ChatMenu.delete,
                  child: Text(l10n.mockDeleteConversation),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _ChatMessages extends StatelessWidget {
  const _ChatMessages({
    required this.state,
    required this.scrollController,
    required this.onRetry,
    required this.onReport,
    required this.reportedResponses,
  });

  final ChatState state;
  final ScrollController scrollController;
  final ValueChanged<String>? onRetry;
  final ValueChanged<String>? onReport;
  final Set<String> reportedResponses;

  @override
  Widget build(BuildContext context) {
    if (state.messages.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(
            AppLocalizations.of(context).chatEmpty,
            textAlign: TextAlign.center,
          ),
        ),
      );
    }
    return ListView.builder(
      controller: scrollController,
      reverse: true,
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 20),
      itemCount: state.messages.length,
      itemBuilder: (context, index) {
        final message = state.messages[state.messages.length - index - 1];
        if (message.role == ChatMessageRole.assistant &&
            message.text.isEmpty &&
            message.status == ChatMessageStatus.failed) {
          return const SizedBox.shrink();
        }
        final requestId = message.generationRequestId;
        final report = onReport;
        return _MessageBubble(
          message: message,
          onRetry: onRetry,
          learningLanguage: state.learningLanguage,
          voiceType: state.voiceType ?? ChatVoiceType.male,
          conversationMode: state.conversationMode,
          onReport:
              report != null &&
                  requestId != null &&
                  message.role == ChatMessageRole.assistant &&
                  message.status == ChatMessageStatus.sent &&
                  !reportedResponses.contains(requestId)
              ? () => report(requestId)
              : null,
        );
      },
    );
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({
    required this.message,
    required this.onRetry,
    required this.learningLanguage,
    required this.voiceType,
    required this.conversationMode,
    required this.onReport,
  });

  final ChatMessage message;
  final ValueChanged<String>? onRetry;
  final LearningLanguage? learningLanguage;
  final ChatVoiceType voiceType;
  final ConversationMode? conversationMode;
  final VoidCallback? onReport;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final colors = Theme.of(context).colorScheme;
    final isUser = message.role == ChatMessageRole.user;
    final avatarLanguage = learningLanguage;
    final avatarMode = conversationMode;
    final time = intl.DateFormat.Hm(
      l10n.localeName,
    ).format(message.createdAt.toLocal());
    final statusLabel = switch (message.status) {
      ChatMessageStatus.sending => isUser ? l10n.chatSending : null,
      ChatMessageStatus.streaming =>
        message.text.isEmpty ? null : l10n.chatTypingIndicator,
      ChatMessageStatus.sent => null,
      ChatMessageStatus.failed => l10n.chatMessageFailed,
      ChatMessageStatus.interrupted => l10n.chatInterrupted,
    };
    final canRetry =
        message.status == ChatMessageStatus.failed ||
        message.status == ChatMessageStatus.interrupted;

    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Row(
        mainAxisAlignment: isUser
            ? MainAxisAlignment.end
            : MainAxisAlignment.start,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          if (!isUser)
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: avatarLanguage != null && avatarMode != null
                  ? ChatAiAvatar(
                      learningLanguage: avatarLanguage,
                      voiceType: voiceType,
                      conversationMode: avatarMode,
                      size: 30,
                    )
                  : const CircleAvatar(
                      radius: 15,
                      child: Icon(Icons.smart_toy_outlined, size: 18),
                    ),
            ),
          Flexible(
            child: Column(
              crossAxisAlignment: isUser
                  ? CrossAxisAlignment.end
                  : CrossAxisAlignment.start,
              children: [
                Container(
                  constraints: const BoxConstraints(maxWidth: 300),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 11,
                  ),
                  decoration: BoxDecoration(
                    color: isUser ? colors.primary : colors.surfaceContainer,
                    borderRadius: BorderRadius.circular(18),
                  ),
                  child: Text(
                    message.text.isEmpty && !isUser
                        ? l10n.chatTypingIndicator
                        : message.text,
                    semanticsLabel: message.text.isEmpty && !isUser
                        ? l10n.chatStreaming
                        : null,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: isUser ? colors.onPrimary : colors.onSurface,
                      height: 1.5,
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.only(top: 3, left: 4, right: 4),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(time, style: Theme.of(context).textTheme.labelSmall),
                      if (statusLabel != null) ...[
                        const SizedBox(width: 6),
                        Text(
                          statusLabel,
                          semanticsLabel:
                              message.status == ChatMessageStatus.streaming
                              ? l10n.chatStreaming
                              : null,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(color: canRetry ? colors.error : null),
                        ),
                      ],
                    ],
                  ),
                ),
                if (onReport != null)
                  TextButton.icon(
                    onPressed: onReport,
                    icon: const Icon(Icons.flag_outlined, size: 16),
                    label: Text(l10n.aiReportTitle),
                  ),
                if (canRetry && onRetry != null)
                  TextButton.icon(
                    onPressed: () => onRetry?.call(message.id),
                    icon: const Icon(Icons.refresh_rounded),
                    label: Text(l10n.chatRetry),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _MessageComposer extends StatefulWidget {
  const _MessageComposer({
    required this.controller,
    required this.focusNode,
    required this.isGenerating,
    required this.onSend,
  });

  final TextEditingController controller;
  final FocusNode focusNode;
  final bool isGenerating;
  final VoidCallback onSend;

  @override
  State<_MessageComposer> createState() => _MessageComposerState();
}

class _MessageComposerState extends State<_MessageComposer> {
  int _codePointCount = 0;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final colors = Theme.of(context).colorScheme;
    final isTooLong = _codePointCount > maxChatMessageCodePoints;
    final canSend =
        widget.controller.text.trim().isNotEmpty &&
        !widget.isGenerating &&
        !isTooLong;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (isTooLong)
            Align(
              alignment: Alignment.centerLeft,
              child: Text(
                l10n.chatMessageTooLong,
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: colors.error),
              ),
            ),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: TextField(
                  controller: widget.controller,
                  focusNode: widget.focusNode,
                  minLines: 1,
                  maxLines: 4,
                  onChanged: (value) => setState(
                    () => _codePointCount = value.trim().runes.length,
                  ),
                  decoration: InputDecoration(
                    hintText: l10n.chatInputHint,
                    border: const OutlineInputBorder(
                      borderRadius: BorderRadius.all(Radius.circular(24)),
                    ),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 12,
                    ),
                    suffixIcon: IconButton(
                      tooltip: l10n.mockEmoji,
                      onPressed: widget.focusNode.requestFocus,
                      icon: const Icon(Icons.emoji_emotions_outlined),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                tooltip: l10n.chatSend,
                onPressed: canSend ? widget.onSend : null,
                icon: const Icon(Icons.send_rounded),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _FailureNotice extends StatelessWidget {
  const _FailureNotice({required this.failure, this.hasScenario = false});

  final ChatApiException? failure;
  final bool hasScenario;

  @override
  Widget build(BuildContext context) {
    final currentFailure = failure;
    if (currentFailure == null) return const SizedBox.shrink();
    final l10n = AppLocalizations.of(context);
    final message = switch (currentFailure.kind) {
      ChatFailureKind.featureUnavailable when hasScenario =>
        l10n.chatScenarioNotAvailable,
      ChatFailureKind.externalAiConsentRequired =>
        l10n.chatExternalAiConsentRequired,
      ChatFailureKind.notConfigured ||
      ChatFailureKind.featureUnavailable => l10n.chatUnavailable,
      ChatFailureKind.invalidInput => l10n.chatInvalidInput,
      ChatFailureKind.authentication => l10n.chatAuthenticationFailed,
      ChatFailureKind.appCheck => l10n.chatAppCheckFailed,
      ChatFailureKind.payloadTooLarge => l10n.chatMessageTooLong,
      ChatFailureKind.rateLimited => l10n.chatRateLimited,
      ChatFailureKind.quotaExceeded => l10n.chatQuotaExceeded,
      ChatFailureKind.freeMonthlyBudget => l10n.chatFreeMonthlyBudget,
      ChatFailureKind.conflict => l10n.chatRequestConflict,
      ChatFailureKind.safetyBlocked => l10n.chatSafetyBlocked,
      ChatFailureKind.timeout => l10n.chatTimedOut,
      ChatFailureKind.serviceUnavailable => l10n.chatServiceUnavailable,
      ChatFailureKind.interrupted => l10n.chatInterrupted,
      ChatFailureKind.network => l10n.chatNetworkError,
      ChatFailureKind.conversationUnavailable =>
        l10n.chatConversationUnavailable,
      ChatFailureKind.protocol ||
      ChatFailureKind.profileUnavailable ||
      ChatFailureKind.unknown => l10n.chatUnknownError,
    };
    final retryAt = currentFailure.retryAt;
    final displayMessage =
        currentFailure.kind == ChatFailureKind.rateLimited && retryAt != null
        ? '$message ${l10n.chatRetryAt(intl.DateFormat.Hm(l10n.localeName).format(retryAt.toLocal()))}'
        : message;
    final errorText = Text(
      displayMessage,
      style: Theme.of(context).textTheme.bodySmall?.copyWith(
        color: Theme.of(context).colorScheme.error,
      ),
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
      child: currentFailure.kind == ChatFailureKind.externalAiConsentRequired
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                errorText,
                TextButton(
                  onPressed: () =>
                      context.push<bool>('/external-ai-consent-review'),
                  child: Text(l10n.externalAiConsentOpen),
                ),
              ],
            )
          : errorText,
    );
  }
}

class _ProfileLoadFailure extends StatelessWidget {
  const _ProfileLoadFailure({required this.failure, required this.onRetry});

  final ChatApiException? failure;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final message = switch (failure?.kind) {
      ChatFailureKind.conversationUnavailable =>
        l10n.chatConversationUnavailable,
      ChatFailureKind.profileUnavailable || null => l10n.chatProfileLoadError,
      _ => l10n.chatHistoryLoadError,
    };
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(message, textAlign: TextAlign.center),
            const SizedBox(height: 12),
            FilledButton(onPressed: onRetry, child: Text(l10n.mockRetry)),
          ],
        ),
      ),
    );
  }
}
