import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockChatScreen extends StatefulWidget {
  const MockChatScreen({
    this.language = LearningLanguage.en,
    this.mode = ConversationMode.daily,
    this.female = false,
    super.key,
  });

  final LearningLanguage language;
  final ConversationMode mode;
  final bool female;

  @override
  State<MockChatScreen> createState() => _MockChatScreenState();
}

class _MockChatScreenState extends State<MockChatScreen> {
  final _message = TextEditingController();
  final _focus = FocusNode();

  @override
  void dispose() {
    _message.dispose();
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = Theme.of(context).colorScheme;
    return MockScaffold(
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
            child: Row(
              children: [
                IconButton(
                  tooltip: l10n.mockBack,
                  onPressed: () => closeMockScreen(context),
                  icon: const Icon(Icons.arrow_back_rounded),
                ),
                MockAvatar(
                  size: 36,
                  female: widget.female,
                  language: widget.language,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${l10n.mockAI} · ${widget.female ? l10n.mockFemaleVoice : l10n.mockMaleVoice}',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      Text(
                        '${widget.language.label(l10n)} · ${widget.mode.label(l10n)}',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
                IconButton(
                  tooltip: l10n.mockStartCall,
                  color: colors.primary,
                  onPressed: () => context.push(
                    '/calling?language=${widget.language.name}'
                    '&mode=${widget.mode.name}&female=${widget.female}',
                  ),
                  icon: const Icon(Icons.call_outlined),
                ),
                PopupMenuButton<String>(
                  tooltip: l10n.mockMore,
                  onSelected: (value) {
                    if (value == 'feedback') {
                      context.push('/feedback');
                    } else {
                      showMockNotice(context);
                    }
                  },
                  itemBuilder: (context) => [
                    PopupMenuItem(
                      value: 'feedback',
                      child: Text(l10n.mockReviewConversation),
                    ),
                    PopupMenuItem(
                      value: 'delete',
                      child: Text(l10n.mockDeleteConversation),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const Divider(),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
              children: [
                Center(child: Chip(label: Text(l10n.mockToday))),
                const SizedBox(height: 8),
                _MessageBubble(
                  text: widget.language.samples.mockMessage('greeting'),
                  language: widget.language,
                  female: widget.female,
                ),
                _MessageBubble(
                  text: widget.language.samples.mockMessage('reply'),
                  user: true,
                ),
                _MessageBubble(
                  text: widget.language.samples.mockMessage('question'),
                  language: widget.language,
                  female: widget.female,
                ),
                _MessageBubble(
                  text: widget.language.samples.mockMessage('answer'),
                  user: true,
                ),
                _MessageBubble(
                  text: widget.language.samples.mockMessage('closing'),
                  language: widget.language,
                  female: widget.female,
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: TextField(
                    controller: _message,
                    focusNode: _focus,
                    minLines: 1,
                    maxLines: 4,
                    onChanged: (_) => setState(() {}),
                    decoration: InputDecoration(
                      hintText: l10n.mockMessageHint,
                      suffixIcon: IconButton(
                        tooltip: l10n.mockEmoji,
                        onPressed: _focus.requestFocus,
                        icon: const Icon(Icons.emoji_emotions_outlined),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(
                  tooltip: l10n.mockSend,
                  onPressed: _message.text.trim().isEmpty
                      ? null
                      : () => showMockNotice(context),
                  icon: const Icon(Icons.send_rounded),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({
    required this.text,
    this.user = false,
    this.language = LearningLanguage.en,
    this.female = false,
  });

  final String text;
  final bool user;
  final LearningLanguage language;
  final bool female;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        mainAxisAlignment: user
            ? MainAxisAlignment.end
            : MainAxisAlignment.start,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          if (!user) MockAvatar(size: 30, language: language, female: female),
          if (user)
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: Text(
                context.l10n.mockMessageTime,
                style: Theme.of(context).textTheme.labelSmall,
              ),
            ),
          Flexible(
            child: Container(
              constraints: const BoxConstraints(maxWidth: 260),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: user ? null : colors.surface,
                gradient: user
                    ? LinearGradient(
                        colors: [colors.inversePrimary, colors.primary],
                      )
                    : null,
                borderRadius: BorderRadius.circular(20),
              ),
              child: Text(
                text,
                style: TextStyle(
                  color: user ? colors.onPrimary : colors.onSurface,
                  height: 1.5,
                ),
              ),
            ),
          ),
          if (!user)
            Padding(
              padding: const EdgeInsets.only(left: 6),
              child: Text(
                context.l10n.mockMessageTime,
                style: Theme.of(context).textTheme.labelSmall,
              ),
            ),
        ],
      ),
    );
  }
}
