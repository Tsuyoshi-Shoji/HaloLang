part of 'startup_bloc.dart';

@freezed
sealed class StartupState with _$StartupState {
  const factory StartupState.initializing() = StartupInitializing;
  const factory StartupState.resolved(StartupStep step) = StartupResolved;
  const factory StartupState.failure(FailureKind failure) = StartupFailure;
}
