import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/setting/application/edit_profile_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/domain/profile_photo_picker.dart';

part 'profile_state.dart';
part 'profile_cubit.freezed.dart';

class ProfileCubit extends Cubit<ProfileState> {
  ProfileCubit(this._load, this._save, this._photoPicker)
    : super(const ProfileState());

  final LoadProfileUseCase _load;
  final EditProfileUseCase _save;
  final ProfilePhotoPicker _photoPicker;

  Future<void> load({bool recoverPhoto = false}) async {
    if (state.status == OperationStatus.loading) return;
    emit(const ProfileState(status: OperationStatus.loading));
    final result = await _load();
    if (isClosed) return;
    if (result case Success(value: final Profile profile)) {
      final photo = await _load.loadPhoto();
      if (isClosed) return;
      emit(switch (photo) {
        Success(:final value) => ProfileState(
          status: OperationStatus.success,
          original: profile,
          draft: profile,
          originalPhoto: value,
          draftPhoto: value,
        ),
        Failure() => const ProfileState(status: OperationStatus.failure),
      });
      if (photo is Success<String?> && recoverPhoto) {
        emit(state.copyWith(isPickingPhoto: true));
        final recovered = await _photoPicker.takeRecovered();
        if (isClosed) return;
        emit(switch (recovered) {
          Success(value: final String value) => state.copyWith(
            isPickingPhoto: false,
            draftPhoto: value,
          ),
          Failure(:final kind) => state.copyWith(
            isPickingPhoto: false,
            photoFailure: kind,
          ),
          _ => state.copyWith(isPickingPhoto: false),
        });
      }
      return;
    }
    emit(const ProfileState(status: OperationStatus.failure));
  }

  Future<void> selectPhoto(ProfilePhotoSource source) async {
    if (state.isSaving || state.isPickingPhoto) return;
    emit(state.copyWith(isPickingPhoto: true, photoFailure: null));
    final result = await _photoPicker.pick(source);
    if (isClosed) return;
    emit(switch (result) {
      Success(value: final String value) => state.copyWith(
        isPickingPhoto: false,
        draftPhoto: value,
      ),
      Success() => state.copyWith(isPickingPhoto: false),
      Failure(:final kind) => state.copyWith(
        isPickingPhoto: false,
        photoFailure: kind,
      ),
    });
  }

  void removePhoto() {
    if (state.isSaving || state.isPickingPhoto) return;
    emit(state.copyWith(draftPhoto: null, photoFailure: null));
  }

  void update(Profile draft) {
    if (state.isSaving || state.isPickingPhoto) return;
    emit(state.copyWith(draft: draft, failure: null));
  }

  Future<void> save(Plan? plan) async {
    final draft = state.draft;
    if (draft == null ||
        state.isSaving ||
        state.isPickingPhoto ||
        (draft == state.original && state.draftPhoto == state.originalPhoto) ||
        !isValidDisplayName(draft.displayName)) {
      return;
    }
    emit(state.copyWith(isSaving: true, failure: null));
    final result = await _save(
      draft,
      confirmedPlan: plan,
      photo: state.draftPhoto,
    );
    if (isClosed) return;
    emit(switch (result) {
      Success() => state.copyWith(isSaving: false, saved: true),
      Failure(:final kind) => state.copyWith(isSaving: false, failure: kind),
    });
  }
}
