import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/setting/application/save_profile_use_case.dart';

part 'initial_settings_state.dart';
part 'initial_settings_cubit.freezed.dart';

class InitialSettingsCubit extends Cubit<InitialSettingsState> {
  InitialSettingsCubit(this._save) : super(const InitialSettingsState());

  final SaveProfileUseCase _save;

  bool get _isLocked =>
      state.status == OperationStatus.loading ||
      state.status == OperationStatus.success;

  void changeName(String name) {
    if (_isLocked) return;
    emit(state.copyWith(name: name, nameHasError: false, failure: null));
  }

  void changeLanguage(LearningLanguage language) {
    if (_isLocked) return;
    emit(state.copyWith(language: language, failure: null));
  }

  void changeMode(ConversationMode mode) {
    if (_isLocked) return;
    emit(state.copyWith(mode: mode, failure: null));
  }

  void changeOccupation(Occupation? occupation) {
    if (_isLocked) return;
    emit(state.copyWith(occupation: occupation, failure: null));
  }

  Future<void> submit({required Plan? confirmedPlan}) async {
    if (_isLocked) return;
    if (!isValidDisplayName(state.name)) {
      emit(state.copyWith(nameHasError: true));
      return;
    }
    emit(state.copyWith(status: OperationStatus.loading, failure: null));
    final result = await _save((
      displayName: state.name,
      learningLanguage: state.language,
      conversationMode: state.mode,
      occupation: state.occupation,
      birthDate: null,
    ), confirmedPlan: confirmedPlan);
    if (isClosed) return;
    emit(switch (result) {
      Success() => state.copyWith(status: OperationStatus.success),
      Failure(:final kind) => state.copyWith(
        status: OperationStatus.failure,
        failure: kind,
      ),
    });
  }
}
