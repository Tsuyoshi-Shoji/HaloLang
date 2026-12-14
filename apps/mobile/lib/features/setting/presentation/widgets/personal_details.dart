import 'package:flutter/material.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/setting/presentation/widgets/occupation_dropdown.dart';

class PersonalDetails extends StatelessWidget {
  const PersonalDetails({
    required this.occupation,
    required this.birthDate,
    required this.enabled,
    required this.onOccupationChanged,
    required this.onBirthDateChanged,
    super.key,
  });

  final Occupation? occupation;
  final DateTime? birthDate;
  final bool enabled;
  final ValueChanged<Occupation?> onOccupationChanged;
  final ValueChanged<DateTime?> onBirthDateChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AppCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l10n.settingPersonalDetailsNotice),
          const SizedBox(height: 12),
          OccupationDropdown(
            occupation: occupation,
            enabled: enabled,
            onChanged: onOccupationChanged,
          ),
          const SizedBox(height: 16),
          InkWell(
            key: const ValueKey('profile-birth-date'),
            onTap: enabled
                ? () async {
                    final now = DateTime.now();
                    final today = DateTime(now.year, now.month, now.day);
                    final current = birthDate;
                    final selected = await showDatePicker(
                      context: context,
                      initialDate: current != null && !current.isAfter(today)
                          ? current
                          : today,
                      firstDate: DateTime(1900),
                      lastDate: today,
                    );
                    if (selected != null && context.mounted) {
                      onBirthDateChanged(selected);
                    }
                  }
                : null,
            child: InputDecorator(
              decoration: InputDecoration(
                labelText: l10n.mockBirthDate,
                suffixIcon: const Icon(Icons.calendar_today_outlined),
              ),
              child: Text(
                birthDate == null
                    ? l10n.settingNotSet
                    : MaterialLocalizations.of(
                        context,
                      ).formatMediumDate(birthDate!),
              ),
            ),
          ),
          if (birthDate != null)
            TextButton(
              onPressed: enabled ? () => onBirthDateChanged(null) : null,
              child: Text(l10n.settingClearBirthDate),
            ),
        ],
      ),
    );
  }
}
