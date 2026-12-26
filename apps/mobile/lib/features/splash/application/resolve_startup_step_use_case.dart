import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

class ResolveStartupStepUseCase {
  const ResolveStartupStepUseCase(
    this._startup,
    this._profiles,
    this._externalAiConsent,
  );

  final StartupRepository _startup;
  final ProfileRepository _profiles;
  final ExternalAiConsent _externalAiConsent;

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
    // 拒否済みなら先へ進め、外部 AI を使う機能の送信境界で拒否する。
    switch (await _externalAiConsent.status()) {
      case Failure(:final kind):
        return Failure(kind);
      case Success(
        value: ExternalAiConsentStatus.notAnswered ||
            ExternalAiConsentStatus.reconsentRequired,
      ):
        return const Success(StartupStep.externalAiConsent);
      case Success():
        break;
    }
    return switch (await _profiles.load()) {
      Failure(:final kind) => Failure(kind),
      Success(value: null) => const Success(StartupStep.initialSettings),
      Success() => const Success(StartupStep.home),
    };
  }
}
