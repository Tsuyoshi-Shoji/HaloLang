import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';

class CompleteTutorialUseCase {
  const CompleteTutorialUseCase(this._repository);

  final StartupRepository _repository;

  Future<Result<void>> call() => _repository.completeTutorial();
}
