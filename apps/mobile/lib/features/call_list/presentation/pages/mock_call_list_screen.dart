import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockCallListScreen extends StatefulWidget {
  const MockCallListScreen({super.key});

  @override
  State<MockCallListScreen> createState() => _MockCallListScreenState();
}

class _MockCallListScreenState extends State<MockCallListScreen> {
  ConversationMode _mode = ConversationMode.daily;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = Theme.of(context).colorScheme;
    return MockScaffold(
      title: l10n.mockCalls,
      headerIcon: Icons.call_rounded,
      homeButton: true,
      backButton: false,
      showNavigation: true,
      navigationIndex: 1,
      child: Column(
        children: [
          MockModeSelector(
            selected: _mode,
            onSelected: (mode) {
              if (mode != null) setState(() => _mode = mode);
            },
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
              children: [
                Text(
                  '${LearningLanguage.en.flag} ${l10n.mockEnglish} · ${l10n.mockAI}',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 16),
                for (final female in [false, true]) ...[
                  ListTile(
                    contentPadding: const EdgeInsets.symmetric(vertical: 8),
                    leading: MockAvatar(
                      female: female,
                      language: LearningLanguage.en,
                    ),
                    title: Text(
                      female ? l10n.mockFemaleVoice : l10n.mockMaleVoice,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                    subtitle: Text(l10n.mockVoiceDescription),
                    trailing: IconButton.filledTonal(
                      tooltip: l10n.mockStartCall,
                      onPressed: () => context.push(
                        '/calling?mode=${_mode.name}&female=$female',
                      ),
                      icon: const Icon(Icons.call_outlined),
                    ),
                  ),
                  const Divider(),
                ],
                const SizedBox(height: 16),
                MockCard(
                  highlighted: true,
                  onTap: () => context.push('/calling?mode=${_mode.name}'),
                  child: Row(
                    children: [
                      CircleAvatar(
                        backgroundColor: colors.primary,
                        foregroundColor: colors.onPrimary,
                        child: const Icon(Icons.shuffle_rounded),
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              l10n.mockRandomCall,
                              style: const TextStyle(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Text(l10n.mockRandomDescription),
                          ],
                        ),
                      ),
                      const Icon(Icons.chevron_right_rounded),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  l10n.mockSelectionNotice,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
