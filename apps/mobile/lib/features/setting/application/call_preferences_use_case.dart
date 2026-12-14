import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/setting/domain/call_preferences_repository.dart';

class CallPreferencesUseCase {
  const CallPreferencesUseCase(this._repository);

  final CallPreferencesRepository _repository;

  Future<Result<CallPreferences>> load() => _repository.load();
  Future<Result<void>> save(CallPreferences preferences) =>
      _repository.save(preferences);
}
