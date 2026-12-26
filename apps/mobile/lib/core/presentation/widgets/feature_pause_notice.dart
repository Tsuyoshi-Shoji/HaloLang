import 'package:flutter/material.dart';
import 'package:halolang/l10n/app_localizations.dart';

class FeaturePauseNotice extends StatelessWidget {
  const FeaturePauseNotice({required this.message, super.key});

  final String Function(AppLocalizations) message;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Semantics(
      liveRegion: true,
      child: Text(
        message(AppLocalizations.of(context)),
        style: theme.textTheme.bodyMedium?.copyWith(
          color: theme.colorScheme.onSurface,
        ),
      ),
    );
  }
}
