import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:halolang/app/app.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/app/di/local_stores.dart';
import 'package:halolang/features/calling/data/bundled_voice_models.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';
import 'package:halolang/l10n/app_localizations.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // 法務文書が未承認のリリース版では、端末内 DB も開かない。
  final localStores =
      kReleaseMode && currentLegalVersion != approvedLegalVersion
      ? null
      : await openLocalStores(
          enableClosedTestCalls:
              kReleaseMode &&
              defaultTargetPlatform == TargetPlatform.android &&
              const bool.fromEnvironment('ENABLE_CLOSED_TEST_CALLS'),
        );
  runApp(buildStartupApp(localStores: localStores));
}

Widget buildStartupApp({
  bool releaseMode = kReleaseMode,
  LocalStores? localStores,
}) {
  if (releaseMode && currentLegalVersion != approvedLegalVersion) {
    return MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(
        body: SafeArea(
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Builder(
                builder: (context) =>
                    Text(AppLocalizations.of(context).legalReleaseUnavailable),
              ),
            ),
          ),
        ),
      ),
    );
  }
  const enabled = bool.fromEnvironment('ENABLE_ON_DEVICE_VALIDATION_CALLS');
  const key = String.fromEnvironment('VOICE_MODEL_VERIFY_PUBLIC_KEY_BASE64');
  const appBuild = int.fromEnvironment(
    'VOICE_MODEL_APP_BUILD',
    defaultValue: 1,
  );
  final models =
      kDebugMode &&
          !kIsWeb &&
          defaultTargetPlatform == TargetPlatform.android &&
          enabled
      ? BundledVoiceModels(publicKeyBase64: key, appBuild: appBuild)
      : null;
  return App(
    dependencies: createDependencies(
      localStores: localStores,
      onDeviceSpeechLoader: models?.loadSpeech,
    ),
  );
}
