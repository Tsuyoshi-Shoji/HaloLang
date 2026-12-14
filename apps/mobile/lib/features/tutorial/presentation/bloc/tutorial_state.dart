part of 'tutorial_cubit.dart';

@freezed
abstract class TutorialState with _$TutorialState {
  const factory TutorialState({
    @Default(0) int page,
    @Default(OperationStatus.initial) OperationStatus status,
  }) = _TutorialState;
}
