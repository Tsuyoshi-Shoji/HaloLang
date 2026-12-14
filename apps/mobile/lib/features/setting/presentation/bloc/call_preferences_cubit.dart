import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/setting/application/call_preferences_use_case.dart';
import 'package:halolang/features/setting/domain/call_preferences_repository.dart';

sealed class CallPreferencesState {
  const CallPreferencesState();
}

final class CallPreferencesLoading extends CallPreferencesState {
  const CallPreferencesLoading();
}

final class CallPreferencesFailure extends CallPreferencesState {
  const CallPreferencesFailure();
}

final class CallPreferencesReady extends CallPreferencesState {
  const CallPreferencesReady(
    this.preferences, {
    this.saving = false,
    this.failed = false,
  });

  final CallPreferences preferences;
  final bool saving;
  final bool failed;
}

class CallPreferencesCubit extends Cubit<CallPreferencesState> {
  CallPreferencesCubit(this._preferences)
    : super(const CallPreferencesLoading());

  final CallPreferencesUseCase _preferences;

  Future<void> load() async {
    emit(const CallPreferencesLoading());
    final result = await _preferences.load();
    if (isClosed) return;
    emit(switch (result) {
      Success(:final value) => CallPreferencesReady(value),
      Failure() => const CallPreferencesFailure(),
    });
  }

  Future<void> save(CallPreferences preferences) async {
    final current = state;
    if (current is! CallPreferencesReady || current.saving) return;
    emit(CallPreferencesReady(current.preferences, saving: true));
    final result = await _preferences.save(preferences);
    if (isClosed) return;
    emit(switch (result) {
      Success() => CallPreferencesReady(preferences),
      Failure() => CallPreferencesReady(current.preferences, failed: true),
    });
  }
}
