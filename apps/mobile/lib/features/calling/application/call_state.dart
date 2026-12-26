import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/core/models/learning_preferences.dart';

enum CallStatus { ready, connecting, active, ending, ended, failure }

class CallState {
  const CallState({
    this.status = CallStatus.ready,
    this.latestText,
    this.speaker,
    this.elapsedSeconds = 0,
    this.isMicrophoneEnabled = false,
    this.isSpeakerEnabled = true,
    this.safetyNotice = false,
    this.failure,
    this.learningLanguage,
    this.subtitles = true,
    this.translation = true,
    this.preferencesSaving = false,
    this.feedbackUploadFailed = false,
    this.feedbackInsufficient = false,
  });

  final CallStatus status;
  final String? latestText;
  final RealtimeCallRole? speaker;
  final int elapsedSeconds;
  final bool isMicrophoneEnabled;
  final bool isSpeakerEnabled;
  final bool safetyNotice;
  final RealtimeCallFailureKind? failure;
  final LearningLanguage? learningLanguage;
  final bool subtitles;
  final bool translation;
  final bool preferencesSaving;
  final bool feedbackUploadFailed;
  final bool feedbackInsufficient;

  CallState copyWith({
    CallStatus? status,
    String? latestText,
    RealtimeCallRole? speaker,
    int? elapsedSeconds,
    bool? isMicrophoneEnabled,
    bool? isSpeakerEnabled,
    bool? safetyNotice,
    RealtimeCallFailureKind? failure,
    bool clearText = false,
    bool clearFailure = false,
    bool clearSpeaker = false,
    LearningLanguage? learningLanguage,
    bool? subtitles,
    bool? translation,
    bool? preferencesSaving,
    bool? feedbackUploadFailed,
    bool clearFeedbackUploadFailure = false,
    bool? feedbackInsufficient,
  }) => CallState(
    status: status ?? this.status,
    latestText: clearText ? null : latestText ?? this.latestText,
    speaker: clearSpeaker ? null : speaker ?? this.speaker,
    elapsedSeconds: elapsedSeconds ?? this.elapsedSeconds,
    isMicrophoneEnabled: isMicrophoneEnabled ?? this.isMicrophoneEnabled,
    isSpeakerEnabled: isSpeakerEnabled ?? this.isSpeakerEnabled,
    safetyNotice: safetyNotice ?? this.safetyNotice,
    failure: clearFailure ? null : failure ?? this.failure,
    learningLanguage: learningLanguage ?? this.learningLanguage,
    subtitles: subtitles ?? this.subtitles,
    translation: translation ?? this.translation,
    preferencesSaving: preferencesSaving ?? this.preferencesSaving,
    feedbackUploadFailed: clearFeedbackUploadFailure
        ? false
        : feedbackUploadFailed ?? this.feedbackUploadFailed,
    feedbackInsufficient: feedbackInsufficient ?? this.feedbackInsufficient,
  );
}
