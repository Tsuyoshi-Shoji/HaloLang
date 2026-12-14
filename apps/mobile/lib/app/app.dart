import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:get_it/get_it.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/router/app_router.dart';
import 'package:halolang/app/theme/app_theme.dart';
import 'package:halolang/core/storage/local_data_retention.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/l10n/app_localizations.dart';

class App extends StatefulWidget {
  const App({required this.dependencies, super.key});

  final GetIt dependencies;

  @override
  State<App> createState() => _AppState();
}

class _AppState extends State<App> {
  late final StartupBloc _startup;
  late final GoRouter _router;
  AppLifecycleListener? _lifecycle;

  @override
  void initState() {
    super.initState();
    _startup = widget.dependencies<StartupBloc>();
    _router = createAppRouter(widget.dependencies, _startup);
    _startup.add(const StartupEvent.requested());
    if (widget.dependencies.isRegistered<LocalDataRetention>()) {
      final retention = widget.dependencies<LocalDataRetention>();
      // 起動時と、日付が変わった後の復帰時に保存期間切れのデータを削除する。
      unawaited(retention.runIfDue());
      _lifecycle = AppLifecycleListener(
        onResume: () => unawaited(retention.runIfDue()),
      );
    }
  }

  @override
  void dispose() {
    _lifecycle?.dispose();
    _router.dispose();
    unawaited(_startup.close());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return BlocProvider.value(
      value: _startup,
      child: BlocListener<StartupBloc, StartupState>(
        listener: (context, state) => _router.go(startupLocation(state)),
        child: MaterialApp.router(
          debugShowCheckedModeBanner: false,
          onGenerateTitle: (context) => AppLocalizations.of(context).appTitle,
          theme: AppTheme.light,
          routerConfig: _router,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          builder: (context, child) => ColoredBox(
            color: Theme.of(context).colorScheme.surfaceContainerHighest,
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 480),
                child: child ?? const SizedBox.shrink(),
              ),
            ),
          ),
          localeListResolutionCallback: (locales, supported) {
            for (final locale in locales ?? <Locale>[]) {
              if (['ja', 'en', 'ko'].contains(locale.languageCode)) {
                return Locale(locale.languageCode);
              }
              if (locale.languageCode == 'zh' &&
                  locale.scriptCode != 'Hant' &&
                  !['TW', 'HK', 'MO'].contains(locale.countryCode)) {
                return const Locale.fromSubtags(
                  languageCode: 'zh',
                  scriptCode: 'Hans',
                );
              }
            }
            return const Locale('en');
          },
        ),
      ),
    );
  }
}
