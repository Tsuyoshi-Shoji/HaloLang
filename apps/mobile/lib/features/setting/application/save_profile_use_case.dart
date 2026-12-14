import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';

class SaveProfileUseCase {
  const SaveProfileUseCase(this._repository);

  final ProfileRepository _repository;

  Future<Result<void>> call(Profile profile, {required Plan? confirmedPlan}) {
    if (!isValidDisplayName(profile.displayName) ||
        !isValidBirthDate(profile.birthDate) ||
        !canSelectPreferences(
          confirmedPlan,
          profile.learningLanguage,
          profile.conversationMode,
        )) {
      return Future.value(const Failure(FailureKind.invalidInput));
    }
    return _repository.save((
      displayName: profile.displayName.trim(),
      learningLanguage: profile.learningLanguage,
      conversationMode: profile.conversationMode,
      occupation: profile.occupation,
      birthDate: profile.birthDate,
    ));
  }
}
