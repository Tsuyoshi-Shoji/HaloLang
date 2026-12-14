import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockErrorScreen extends StatelessWidget {
  const MockErrorScreen({super.key});

  @override
  Widget build(BuildContext context) => MockScaffold(
    child: Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ExcludeSemantics(
              child: Icon(
                Icons.warning_amber_rounded,
                size: 100,
                color: Theme.of(context).colorScheme.primary,
              ),
            ),
            const SizedBox(height: 32),
            Text(
              context.l10n.mockErrorTitle,
              style: Theme.of(
                context,
              ).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 16),
            Text(context.l10n.mockErrorBody, textAlign: TextAlign.center),
            const SizedBox(height: 32),
            MockPrimaryButton(
              label: context.l10n.mockRetry,
              onPressed: () => context.go('/splash'),
            ),
          ],
        ),
      ),
    ),
  );
}
