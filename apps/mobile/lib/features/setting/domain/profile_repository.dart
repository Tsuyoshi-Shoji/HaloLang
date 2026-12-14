import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/profile.dart';

abstract interface class ProfileRepository {
  Future<Result<Profile?>> load();
  Future<Result<void>> save(Profile profile);
  Future<Result<String?>> loadPhoto();
  Future<Result<void>> saveWithPhoto(Profile profile, String? photo);
}
