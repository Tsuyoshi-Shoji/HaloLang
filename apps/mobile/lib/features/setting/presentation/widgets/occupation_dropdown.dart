import 'package:flutter/material.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/occupation_presentation.dart';

/// 職業の選択欄。自由入力は設けず、未選択（null）を選べる。
class OccupationDropdown extends StatelessWidget {
  const OccupationDropdown({
    required this.occupation,
    required this.enabled,
    required this.onChanged,
    super.key,
  });

  final Occupation? occupation;
  final bool enabled;
  final ValueChanged<Occupation?> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return DropdownButtonFormField<Occupation?>(
      key: ValueKey(occupation),
      initialValue: occupation,
      isExpanded: true,
      decoration: InputDecoration(labelText: l10n.mockOccupation),
      items: [
        DropdownMenuItem(value: null, child: Text(l10n.occupationNotSelected)),
        if (occupation case final current?
            when !Occupation.selectable.contains(current))
          DropdownMenuItem(value: current, child: Text(current.label(l10n))),
        for (final option in Occupation.selectable)
          DropdownMenuItem(value: option, child: Text(option.label(l10n))),
      ],
      onChanged: enabled ? onChanged : null,
    );
  }
}
