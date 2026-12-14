import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';

class LoadProfileUseCase {
  const LoadProfileUseCase(this._repository);

  final ProfileRepository _repository;

  Future<Result<Profile?>> call() => _repository.load();

  Future<Result<String?>> loadPhoto() => _repository.loadPhoto();
}
