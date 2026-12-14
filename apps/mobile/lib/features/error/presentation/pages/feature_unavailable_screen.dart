import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/l10n/app_localizations.dart';

class FeatureUnavailableScreen extends StatelessWidget {
  const FeatureUnavailableScreen({
    required this.title,
    this.navigationPath,
    super.key,
  });

  final String title;
  final String? navigationPath;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return PopScope(
      canPop: navigationPath == null,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop && navigationPath != null) context.go('/home');
      },
      child: AppScaffold(
        title: title,
        backButton: navigationPath == null,
        homeButton: true,
        bottomNavigationBar: navigationPath == null
            ? null
            : AppNavigation(selectedPath: navigationPath),
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            Text(l10n.homeUnavailable),
            const SizedBox(height: 24),
            PrimaryActionButton(
              label: l10n.mockHome,
              onPressed: () => context.go('/home'),
            ),
          ],
        ),
      ),
    );
  }
}
