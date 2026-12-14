import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/splash/application/resolve_startup_step_use_case.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';

part 'startup_event.dart';
part 'startup_state.dart';
part 'startup_bloc.freezed.dart';

class StartupBloc extends Bloc<StartupEvent, StartupState> {
  StartupBloc(
    this._resolve, {
    this.minimumSplashDuration = const Duration(seconds: 3),
  }) : super(const StartupState.initializing()) {
    on<StartupEvent>(_onRequested);
  }

  final ResolveStartupStepUseCase _resolve;
  final Duration minimumSplashDuration;
  bool _isResolving = false;
  bool _isFirstRequest = true;

  Future<void> _onRequested(
    StartupEvent event,
    Emitter<StartupState> emit,
  ) async {
    if (_isResolving) return;
    _isResolving = true;
    final minimumWait = _isFirstRequest
        ? Future<void>.delayed(minimumSplashDuration)
        : null;
    _isFirstRequest = false;
    try {
      emit(const StartupState.initializing());
      final result = await _resolve();
      if (minimumWait != null) await minimumWait;
      if (emit.isDone) return;
      emit(switch (result) {
        Success(:final value) => StartupState.resolved(value),
        Failure(:final kind) => StartupState.failure(kind),
      });
    } finally {
      _isResolving = false;
    }
  }
}
