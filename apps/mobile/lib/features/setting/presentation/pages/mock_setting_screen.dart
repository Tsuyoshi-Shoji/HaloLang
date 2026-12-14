import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockSettingScreen extends StatefulWidget {
  const MockSettingScreen({super.key});

  @override
  State<MockSettingScreen> createState() => _MockSettingScreenState();
}

class _MockSettingScreenState extends State<MockSettingScreen> {
  bool _subtitles = true;
  bool _translation = true;
  bool _feedback = false;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return MockScaffold(
      title: l10n.mockSettings,
      backButton: false,
      showNavigation: true,
      navigationIndex: 3,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
        children: [
          MockCard(
            key: const ValueKey('setting-profile-card'),
            padding: const EdgeInsets.all(12),
            onTap: () => context.push('/profile'),
            child: Row(
              children: [
                MockProfileAvatar(onPressed: () => context.push('/profile')),
                const SizedBox(width: 16),
                Expanded(
                  child: Text(
                    l10n.mockSampleName,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          MockCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                _SettingTile(
                  icon: Icons.person_outline_rounded,
                  label: l10n.mockName,
                  value: l10n.mockSampleName,
                  readOnly: true,
                ),
                const Divider(indent: 16, endIndent: 16),
                _SettingTile(
                  icon: Icons.public_rounded,
                  label: l10n.mockLanguage,
                  value: l10n.mockEnglish,
                  readOnly: true,
                ),
                const Divider(indent: 16, endIndent: 16),
                _SettingTile(
                  icon: Icons.work_outline_rounded,
                  label: l10n.mockOccupation,
                  value: l10n.mockOccupationEmployee,
                  readOnly: true,
                ),
                const Divider(indent: 16, endIndent: 16),
                _SettingTile(
                  icon: Icons.cake_outlined,
                  label: l10n.mockBirthDate,
                  value: MaterialLocalizations.of(
                    context,
                  ).formatMediumDate(mockSampleBirthDate),
                  readOnly: true,
                ),
                const Divider(indent: 16, endIndent: 16),
                _SettingTile(
                  icon: Icons.forum_outlined,
                  label: l10n.mockMode,
                  value: l10n.mockDaily,
                  readOnly: true,
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          MockCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                _SettingTile(
                  icon: Icons.workspace_premium_outlined,
                  label: l10n.mockSubscription,
                  value: l10n.mockStandard,
                  path: '/plans',
                ),
                const Divider(indent: 16, endIndent: 16),
                _SettingTile(
                  icon: Icons.menu_book_outlined,
                  label: l10n.mockTutorial,
                  path: '/tutorial?read-only=true',
                ),
              ],
            ),
          ),
          MockSectionTitle(l10n.mockCallSettings),
          MockCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                SwitchListTile(
                  title: Text(l10n.mockSubtitles),
                  value: _subtitles,
                  onChanged: (value) => setState(() => _subtitles = value),
                ),
                SwitchListTile(
                  title: Text(l10n.mockTranslation),
                  value: _translation,
                  onChanged: (value) => setState(() => _translation = value),
                ),
                SwitchListTile(
                  title: Text(l10n.mockCallFeedback),
                  subtitle: Text(l10n.mockSelectionNotice),
                  value: _feedback,
                  onChanged: (value) => setState(() => _feedback = value),
                ),
              ],
            ),
          ),
          MockSectionTitle(l10n.mockDataManagement),
          MockCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                _SettingTile(
                  icon: Icons.delete_outline_rounded,
                  label: l10n.mockDeleteHistory,
                ),
                const Divider(indent: 16, endIndent: 16),
                _SettingTile(
                  icon: Icons.restart_alt_rounded,
                  label: l10n.mockResetProfile,
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
            child: SizedBox(
              width: double.infinity,
              child: OutlinedButton.icon(
                onPressed: () => showMockNotice(context),
                icon: const Icon(Icons.login_rounded),
                label: Text(l10n.mockLogin),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: Text(
              l10n.mockRetention,
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ),
          MockCard(
            padding: EdgeInsets.zero,
            child: _SettingTile(
              icon: Icons.mail_outline_rounded,
              label: l10n.mockContact,
              path: '/contact',
            ),
          ),
          MockSectionTitle(l10n.mockLegalSection),
          MockCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                _SettingTile(
                  icon: Icons.description_outlined,
                  label: l10n.mockTerms,
                  path: '/terms?read-only=true',
                ),
                const Divider(indent: 16, endIndent: 16),
                _SettingTile(
                  icon: Icons.shield_outlined,
                  label: l10n.mockPrivacy,
                  path: '/terms?read-only=true',
                ),
                const Divider(indent: 16, endIndent: 16),
                _SettingTile(
                  icon: Icons.balance_rounded,
                  label: l10n.mockCommercialLaw,
                  path: '/legal',
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _SettingTile extends StatelessWidget {
  const _SettingTile({
    required this.icon,
    required this.label,
    this.value,
    this.path,
    this.readOnly = false,
  });

  final IconData icon;
  final String label;
  final String? value;
  final String? path;
  final bool readOnly;

  @override
  Widget build(BuildContext context) {
    final destination = path;
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
      leading: Icon(icon, color: Theme.of(context).colorScheme.primary),
      title: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 12,
        runSpacing: 6,
        children: [
          Text(label),
          if (value case final value?)
            Text(
              value,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: Theme.of(context).colorScheme.primary,
              ),
            ),
        ],
      ),
      trailing: readOnly ? null : const Icon(Icons.chevron_right_rounded),
      onTap: readOnly
          ? null
          : destination == null
          ? () => showMockNotice(context)
          : () => context.push(destination),
    );
  }
}
