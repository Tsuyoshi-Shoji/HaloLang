import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/occupation_presentation.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';
import 'package:halolang/features/setting/presentation/widgets/profile_form.dart';

class MockProfileForm extends StatefulWidget {
  const MockProfileForm({this.initial = false, super.key});

  final bool initial;

  @override
  State<MockProfileForm> createState() => _MockProfileFormState();
}

class _MockProfileFormState extends State<MockProfileForm> {
  String? _name;
  Occupation? _occupation = Occupation.officeWorker;
  DateTime _birthDate = mockSampleBirthDate;
  LearningLanguage _language = LearningLanguage.en;
  ConversationMode _mode = ConversationMode.daily;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ProfileForm(
      initial: widget.initial,
      name: _name ?? (widget.initial ? '' : l10n.mockSampleName),
      language: _language,
      mode: _mode,
      onNameChanged: (name) => setState(() => _name = name),
      onLanguageSelected: (language) => setState(() => _language = language),
      onModeSelected: (mode) => setState(() => _mode = mode),
      profileAvatar: MockProfileAvatar(
        size: CompactLayout.isEnabled(context) ? 56 : 100,
        onPressed: () => showMockNotice(context),
      ),
      personalDetails: widget.initial
          ? null
          : _PersonalDetails(
              occupation: _occupation,
              birthDate: _birthDate,
              onOccupationChanged: (occupation) =>
                  setState(() => _occupation = occupation),
              onBirthDatePressed: () => _selectBirthDate(context),
            ),
      selectionNotice: Text(
        l10n.mockSelectionNotice,
        style: Theme.of(context).textTheme.bodySmall,
      ),
      onSubmit: () {
        showMockNotice(context);
        if (widget.initial) context.go('/home');
      },
    );
  }

  Future<void> _selectBirthDate(BuildContext context) async {
    final selectedDate = await showDatePicker(
      context: context,
      initialDate: _birthDate,
      firstDate: DateTime(1900),
      lastDate: DateTime.now(),
    );
    if (selectedDate != null && mounted) {
      setState(() => _birthDate = selectedDate);
    }
  }
}

class _PersonalDetails extends StatelessWidget {
  const _PersonalDetails({
    required this.occupation,
    required this.birthDate,
    required this.onOccupationChanged,
    required this.onBirthDatePressed,
  });

  final Occupation? occupation;
  final DateTime birthDate;
  final ValueChanged<Occupation?> onOccupationChanged;
  final VoidCallback onBirthDatePressed;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return MockCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        children: [
          DropdownButtonFormField<Occupation?>(
            key: const ValueKey('profile-occupation'),
            initialValue: occupation,
            isExpanded: true,
            decoration: InputDecoration(labelText: l10n.mockOccupation),
            items: [
              DropdownMenuItem(value: null, child: Text(l10n.settingNotSet)),
              for (final option in Occupation.selectable)
                DropdownMenuItem(
                  value: option,
                  child: Text(option.label(l10n)),
                ),
            ],
            onChanged: onOccupationChanged,
          ),
          const SizedBox(height: 16),
          Semantics(
            button: true,
            child: InkWell(
              key: const ValueKey('profile-birth-date'),
              onTap: onBirthDatePressed,
              child: InputDecorator(
                decoration: InputDecoration(
                  labelText: l10n.mockBirthDate,
                  suffixIcon: const Icon(Icons.calendar_today_outlined),
                ),
                child: Text(
                  MaterialLocalizations.of(context).formatMediumDate(birthDate),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
