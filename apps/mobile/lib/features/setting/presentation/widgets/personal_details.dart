import 'package:flutter/material.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/setting/presentation/widgets/occupation_dropdown.dart';

class PersonalDetails extends StatelessWidget {
  const PersonalDetails({
    required this.occupation,
    required this.enabled,
    required this.onOccupationChanged,
    super.key,
  });

  final Occupation? occupation;
  final bool enabled;
  final ValueChanged<Occupation?> onOccupationChanged;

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
        ],
      ),
    );
  }
}
