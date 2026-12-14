part of 'initial_settings_cubit.dart';

@Freezed(toStringOverride: false)
abstract class InitialSettingsState with _$InitialSettingsState {
  const factory InitialSettingsState({
    @Default('') String name,
    @Default(LearningLanguage.en) LearningLanguage language,
    @Default(ConversationMode.daily) ConversationMode mode,
    Occupation? occupation,
    @Default(false) bool nameHasError,
    @Default(OperationStatus.initial) OperationStatus status,
    FailureKind? failure,
  }) = _InitialSettingsState;
}
