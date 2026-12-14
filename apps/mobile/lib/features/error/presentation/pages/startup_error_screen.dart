import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/l10n/app_localizations.dart';

class StartupErrorScreen extends StatelessWidget {
  const StartupErrorScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AppScaffold(
      title: l10n.appTitle,
      child: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          const Icon(Icons.error_outline, size: 64),
          InlineError(l10n.startupLoadError),
          PrimaryActionButton(
            label: l10n.startupRetry,
            onPressed: () =>
                context.read<StartupBloc>().add(const StartupEvent.requested()),
          ),
        ],
      ),
    );
  }
}
