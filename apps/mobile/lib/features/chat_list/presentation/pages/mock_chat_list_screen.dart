import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockChatListScreen extends StatefulWidget {
  const MockChatListScreen({super.key});

  @override
  State<MockChatListScreen> createState() => _MockChatListScreenState();
}

class _MockChatListScreenState extends State<MockChatListScreen> {
  ConversationMode? _filter;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final samples = [
      (LearningLanguage.en, ConversationMode.daily, false),
      (LearningLanguage.ja, ConversationMode.business, true),
      (LearningLanguage.ko, ConversationMode.daily, true),
      (LearningLanguage.zh, ConversationMode.business, false),
    ];
    return MockScaffold(
      title: l10n.mockChat,
      headerIcon: Icons.chat_rounded,
      backButton: false,
      homeButton: true,
      showNavigation: true,
      navigationIndex: 0,
      floatingActionButton: FloatingActionButton(
        tooltip: l10n.mockNewChat,
        onPressed: () => context.push('/chat'),
        child: const Icon(Icons.add_comment_outlined),
      ),
      child: Column(
        children: [
          MockModeSelector(
            includeAll: true,
            selected: _filter,
            onSelected: (mode) => setState(() => _filter = mode),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 90),
              children: [
                for (final sample in samples)
                  if (_filter == null || _filter == sample.$2)
                    _ChatTile(
                      language: sample.$1,
                      mode: sample.$2,
                      female: sample.$3,
                    ),
                if (_filter == null)
                  ListTile(
                    contentPadding: const EdgeInsets.symmetric(
                      vertical: 16,
                      horizontal: 8,
                    ),
                    leading: CircleAvatar(
                      backgroundColor: Theme.of(
                        context,
                      ).colorScheme.primaryContainer,
                      child: const Icon(Icons.auto_graph_rounded),
                    ),
                    title: Text(l10n.mockFeedback),
                    subtitle: Text(
                      l10n.mockFeedbackSummary,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    trailing: Text(l10n.mockYesterday),
                    onTap: () => context.push('/feedback'),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ChatTile extends StatelessWidget {
  const _ChatTile({
    required this.language,
    required this.mode,
    required this.female,
  });

  final LearningLanguage language;
  final ConversationMode mode;
  final bool female;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      children: [
        ListTile(
          contentPadding: const EdgeInsets.symmetric(vertical: 14),
          leading: MockAvatar(female: female, language: language),
          title: Text(
            '${female ? l10n.mockFemaleVoice : l10n.mockMaleVoice} · ${l10n.mockAI}',
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
          subtitle: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '${language.label(l10n)} · ${mode.label(l10n)}',
                style: TextStyle(color: Theme.of(context).colorScheme.primary),
              ),
              const SizedBox(height: 5),
              Text(
                language.samples.mockMessage('greeting'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
          trailing: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(l10n.mockSampleTime),
              if (language == LearningLanguage.en) ...[
                const SizedBox(height: 6),
                Badge(label: Text(l10n.mockUnreadCount(2))),
              ],
            ],
          ),
          onTap: () => context.push(
            '/chat?language=${language.name}&mode=${mode.name}'
            '&female=$female',
          ),
        ),
        const Divider(),
      ],
    );
  }
}
