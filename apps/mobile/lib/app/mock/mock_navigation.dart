import 'package:flutter/material.dart';
import 'package:halolang/core/presentation/widgets/app_components.dart';

class MockNavigation extends StatelessWidget {
  const MockNavigation({
    this.selectedIndex,
    this.settingsPath = '/settings',
    super.key,
  });

  final int? selectedIndex;
  final String settingsPath;

  @override
  Widget build(BuildContext context) =>
      AppNavigation(selectedIndex: selectedIndex, settingsPath: settingsPath);
}
