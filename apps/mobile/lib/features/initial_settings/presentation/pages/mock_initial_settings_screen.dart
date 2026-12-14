import 'package:flutter/material.dart';
import 'package:halolang/features/setting/presentation/widgets/mock_profile_form.dart';

class MockInitialSettingsScreen extends StatelessWidget {
  const MockInitialSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) => const MockProfileForm(initial: true);
}
