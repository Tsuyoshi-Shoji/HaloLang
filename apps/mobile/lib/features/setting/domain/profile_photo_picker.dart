import 'package:halolang/core/errors/result.dart';

enum ProfilePhotoSource { camera, library }

abstract interface class ProfilePhotoPicker {
  Future<Result<String?>> pick(ProfilePhotoSource source);
  Future<Result<String?>> takeRecovered();
}
