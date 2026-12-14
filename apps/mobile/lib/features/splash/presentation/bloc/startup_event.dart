part of 'startup_bloc.dart';

@freezed
sealed class StartupEvent with _$StartupEvent {
  const factory StartupEvent.requested() = StartupRequested;
  const factory StartupEvent.stepCompleted() = StartupStepCompleted;
}
