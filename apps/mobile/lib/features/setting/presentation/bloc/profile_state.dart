part of 'profile_cubit.dart';

@freezed
abstract class ProfileState with _$ProfileState {
  const factory ProfileState({
    @Default(OperationStatus.initial) OperationStatus status,
    Profile? original,
    Profile? draft,
    String? originalPhoto,
    String? draftPhoto,
    @Default(false) bool isPickingPhoto,
    FailureKind? photoFailure,
    @Default(false) bool isSaving,
    @Default(false) bool saved,
    FailureKind? failure,
  }) = _ProfileState;
}
