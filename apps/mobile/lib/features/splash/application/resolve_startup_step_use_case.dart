import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

class ResolveStartupStepUseCase {
  const ResolveStartupStepUseCase(this._startup, this._profiles);

  final StartupRepository _startup;
  final ProfileRepository _profiles;

  Future<Result<StartupStep>> call() async {
    switch (await _startup.loadTutorialCompleted()) {
      case Failure(:final kind):
        return Failure(kind);
      case Success(value: false):
        return const Success(StartupStep.tutorial);
      case Success(value: true):
        break;
    }
    switch (await _startup.loadAcceptedLegalVersion()) {
      case Failure(:final kind):
        return Failure(kind);
      case Success(:final value):
        if (value != currentLegalVersion) {
          return const Success(StartupStep.terms);
        }
    }
    return switch (await _profiles.load()) {
      Failure(:final kind) => Failure(kind),
      Success(value: null) => const Success(StartupStep.initialSettings),
      Success() => const Success(StartupStep.home),
    };
  }
}
