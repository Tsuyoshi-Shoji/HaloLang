import 'package:halolang/core/errors/result.dart';

enum StartupStep { tutorial, terms, externalAiConsent, initialSettings, home }

abstract interface class StartupRepository {
  Future<Result<bool>> loadTutorialCompleted();
  Future<Result<void>> completeTutorial();
  Future<Result<String?>> loadAcceptedLegalVersion();
  Future<Result<void>> acceptLegalVersion(String version);
}
