import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';

class EditProfileUseCase {
  const EditProfileUseCase(this._repository);

  final ProfileRepository _repository;

  Future<Result<void>> call(
    Profile profile, {
    required Plan? confirmedPlan,
    String? photo,
  }) async {
    final loaded = await _repository.load();
    switch (loaded) {
      case Failure(:final kind):
        return Failure(kind);
      case Success(value: final previous):
        if (previous == null ||
            !isValidDisplayName(profile.displayName) ||
            (profile.birthDate != previous.birthDate &&
                !isValidBirthDate(profile.birthDate)) ||
            (profile.learningLanguage != previous.learningLanguage &&
                !canSelectPreferences(
                  confirmedPlan,
                  profile.learningLanguage,
                  ConversationMode.daily,
                )) ||
            (profile.conversationMode != previous.conversationMode &&
                !canSelectPreferences(
                  confirmedPlan,
                  LearningLanguage.en,
                  profile.conversationMode,
                ))) {
          return const Failure(FailureKind.invalidInput);
        }
        return _repository.saveWithPhoto((
          displayName: profile.displayName.trim(),
          learningLanguage: profile.learningLanguage,
          conversationMode: profile.conversationMode,
          occupation: profile.occupation,
          birthDate: profile.birthDate,
        ), photo);
    }
  }
}
