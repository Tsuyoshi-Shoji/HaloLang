import 'package:flutter/material.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockContactScreen extends StatelessWidget {
  const MockContactScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return MockScaffold(
      title: l10n.mockContact,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
        children: [
          MockCard(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                MockSectionTitle(l10n.mockCategory),
                DropdownButtonFormField<String>(
                  isExpanded: true,
                  hint: Text(l10n.mockSelect),
                  items: [
                    for (final category in [
                      'bug',
                      'purchase',
                      'account',
                      'ai',
                      'other',
                    ])
                      DropdownMenuItem(
                        value: category,
                        child: Text(l10n.mockContactCategory(category)),
                      ),
                  ],
                  onChanged: (_) {},
                ),
                MockSectionTitle(l10n.mockContactBody),
                TextField(
                  minLines: 4,
                  maxLines: 10,
                  maxLength: 2000,
                  decoration: InputDecoration(hintText: l10n.mockContactHint),
                ),
                MockSectionTitle(l10n.mockReplyEmail),
                TextField(
                  keyboardType: TextInputType.emailAddress,
                  decoration: InputDecoration(
                    hintText: l10n.mockEmailHint,
                    helperText: l10n.mockReplyHint,
                    helperMaxLines: 4,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Text(l10n.mockContactSafety),
          const SizedBox(height: 12),
          MockPrimaryButton(
            label: l10n.mockSend,
            onPressed: () => showMockNotice(context),
          ),
        ],
      ),
    );
  }
}
