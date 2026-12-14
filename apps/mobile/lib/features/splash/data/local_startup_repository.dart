import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';

class LocalStartupRepository implements StartupRepository {
  const LocalStartupRepository(this._store);

  final SettingsStore _store;
  static const tutorialKey = 'halolang.tutorial_completed.v1';
  static const consentKey = 'halolang.legal_consent.v1';

  @override
  Future<Result<bool>> loadTutorialCompleted() async {
    final result = await _store.read(tutorialKey);
    return switch (result) {
      Success(value: null) => const Success(false),
      Success(value: 'true') => const Success(true),
      Success() => _corruptTutorial(),
      Failure(:final kind) => Failure(kind),
    };
  }

  Result<bool> _corruptTutorial() {
    AppLogger.warning('tutorial_state_invalid');
    return const Failure(FailureKind.corruptData);
  }

  @override
  Future<Result<void>> completeTutorial() => _store.write(tutorialKey, 'true');

  @override
  Future<Result<String?>> loadAcceptedLegalVersion() => _store.read(consentKey);

  @override
  Future<Result<void>> acceptLegalVersion(String version) =>
      _store.write(consentKey, version);
}
