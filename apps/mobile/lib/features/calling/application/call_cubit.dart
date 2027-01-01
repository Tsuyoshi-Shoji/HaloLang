import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/unique_id.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/calling/application/call_history_deletion_coordinator.dart';
import 'package:halolang/features/calling/application/call_state.dart';
import 'package:halolang/features/calling/domain/realtime_call_audio.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/calling/domain/call_consent_repository.dart';
import 'package:halolang/features/calling/domain/call_history_repository.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/setting/application/call_preferences_use_case.dart';
import 'package:halolang/features/setting/domain/call_preferences_repository.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';

class CallCubit extends Cubit<CallState> {
  CallCubit(
    this._client,
    this._loadProfile,
    this._audio, {
    this._fetchEntitlement,
    this.consentRepository,
    this.externalAiGate,
    this.callPreferences,
    this.feedbackRepository,
    this.historyRepository,
    this.historyDeletionCoordinator,
    this.usesOnDeviceSpeech = false,
    this.usesQwenValidation = false,
    this.usesClosedTestCalls = false,
  }) : super(const CallState()) {
    historyDeletionCoordinator?.register(
      this,
      CallHistoryDeletionParticipant(
        sealHistoryWrites: prepareHistoryDeletion,
        hasUnconfirmedCall: () => _historyId != null,
      ),
    );
    final client = _client;
    if (client case final CallMicrophoneLifecycle microphone) {
      microphone.setTurnGuard(
        () =>
            !isClosed &&
                !_isDisposing &&
                state.status == CallStatus.active &&
                state.isMicrophoneEnabled &&
                _microphoneCanSend
            ? _microphoneRevision
            : null,
      );
    }
  }

  final bool usesOnDeviceSpeech;
  final bool usesQwenValidation;
  final bool usesClosedTestCalls;

  final RealtimeCallClient _client;
  final LoadProfileUseCase _loadProfile;
  final RealtimeCallAudio _audio;
  final FetchEntitlementUseCase? _fetchEntitlement;
  final CallConsentRepository? consentRepository;

  /// 外部 AI へ音声を送る前に、現行版の初回一括同意を確認する。未設定なら判定しない。
  final ExternalAiSendGate? externalAiGate;
  final CallPreferencesUseCase? callPreferences;
  final FeedbackRepository? feedbackRepository;
  final CallHistoryRepository? historyRepository;
  final CallHistoryDeletionCoordinator? historyDeletionCoordinator;
  CallPreferences _preferences = defaultCallPreferences;

  StreamSubscription<RealtimeCallEvent>? _events;
  StreamSubscription<Uint8List>? _recordedAudio;
  Timer? _durationTimer;
  Future<void> _playbackQueue = Future<void>.value();
  Future<void> _microphoneQueue = Future<void>.value();
  int _playbackEpoch = 0;
  int _microphoneRevision = 0;
  bool _clientRetired = false;
  bool _requestingMicrophonePermission = false;
  bool _isDisposing = false;
  bool _microphoneCanSend = false;
  bool _microphoneSelectionTouched = false;
  bool _desiredMicrophoneEnabled = false;
  final _feedbackMessages = <String>[];
  DateTime? _feedbackDate;
  String? _feedbackSessionId;
  LearningLanguage? _feedbackLanguage;
  ConversationMode? _feedbackMode;
  Future<void>? _feedbackSubmission;
  final _historyMessages = <CallHistoryMessage>[];
  Future<void> _historyQueue = Future<void>.value();
  String? _historyId;
  DateTime? _historyCreatedAt;
  CallVoiceType? _historyVoice;
  bool _historyFailed = false;
  bool _historyWritesSealed = false;
  bool _connectInFlight = false;
  final _pendingClientCloses = <Future<void>>{};

  bool get canRetry => !usesOnDeviceSpeech || !_clientRetired;
  bool get isRequestingMicrophonePermission => _requestingMicrophonePermission;
  bool get requiresExplicitTurnEnd => _client is RealtimeCallTurnControl;

  /// 初回だけ同意を求め、端末に保存した同意を再利用する通話方式か。
  bool get requiresStoredConsent =>
      usesOnDeviceSpeech ||
      usesQwenValidation ||
      usesClosedTestCalls ||
      _client is ManualCallMicrophoneLifecycle;

  Future<Result<bool>> hasCurrentConsent() async {
    final repository = consentRepository;
    if (repository == null) return const Failure(FailureKind.storage);
    return repository.hasCurrentConsent();
  }

  Future<Result<void>> acceptCurrentNotice() async {
    final repository = consentRepository;
    if (repository == null) return const Failure(FailureKind.storage);
    return repository.acceptCurrentNotice();
  }

  Future<void> startCall({CallSelection? selection}) async {
    if (isClosed || _isDisposing || _historyWritesSealed) return;
    if (state.status != CallStatus.ready &&
        state.status != CallStatus.failure) {
      return;
    }
    if (!canRetry) return;
    final deletionCoordinator = historyDeletionCoordinator;
    if (deletionCoordinator != null) {
      try {
        if (!await deletionCoordinator.canStartCall()) {
          if (!isClosed && !_isDisposing) {
            _fail(RealtimeCallFailureKind.unavailable, stopResources: false);
          }
          return;
        }
      } on ChatApiException {
        if (!isClosed && !_isDisposing) {
          _fail(RealtimeCallFailureKind.unavailable, stopResources: false);
        }
        return;
      }
    }
    if (isClosed ||
        _isDisposing ||
        _historyWritesSealed ||
        (state.status != CallStatus.ready &&
            state.status != CallStatus.failure)) {
      return;
    }
    if (!await _waitForHistory()) {
      _fail(RealtimeCallFailureKind.unavailable, stopResources: false);
      return;
    }
    if (isClosed ||
        _isDisposing ||
        _historyWritesSealed ||
        (state.status != CallStatus.ready &&
            state.status != CallStatus.failure)) {
      return;
    }
    _historyFailed = false;
    if (requiresStoredConsent && historyRepository == null) {
      _fail(RealtimeCallFailureKind.unavailable, stopResources: false);
      return;
    }
    _microphoneSelectionTouched = false;
    _desiredMicrophoneEnabled = false;
    _feedbackMessages.clear();
    _feedbackDate = DateTime.now();
    _feedbackSessionId = createUniqueId();
    _feedbackLanguage = null;
    _feedbackMode = null;
    _historyMessages.clear();
    _historyId = createUniqueId();
    _historyCreatedAt = DateTime.now().toUtc();
    emit(
      state.copyWith(
        status: CallStatus.connecting,
        clearFailure: true,
        clearText: true,
        clearSpeaker: true,
        safetyNotice: false,
        clearFeedbackUploadFailure: true,
        feedbackInsufficient: false,
      ),
    );
    final gate = externalAiGate;
    if (gate != null) {
      bool allowed;
      try {
        allowed = await gate.allowsExternalSend();
      } on Object {
        allowed = false;
      }
      if (isClosed || _isDisposing || state.status != CallStatus.connecting) {
        return;
      }
      if (!allowed) {
        _fail(
          RealtimeCallFailureKind.externalAiConsentRequired,
          stopResources: false,
        );
        return;
      }
    }
    if (requiresStoredConsent) {
      final consent = await hasCurrentConsent();
      if (isClosed || _isDisposing || state.status != CallStatus.connecting) {
        return;
      }
      if (consent is! Success<bool> || !consent.value) {
        _fail(RealtimeCallFailureKind.unavailable, stopResources: false);
        return;
      }
    }
    final preferences = callPreferences;
    if (preferences != null) {
      final loaded = await preferences.load();
      if (isClosed || _isDisposing || state.status != CallStatus.connecting) {
        return;
      }
      if (loaded is! Success<CallPreferences>) {
        _fail(RealtimeCallFailureKind.unavailable, stopResources: false);
        return;
      }
      _preferences = loaded.value;
      emit(
        state.copyWith(
          subtitles: _preferences.subtitles,
          translation: _preferences.translation,
        ),
      );
    }
    final result = await _loadProfile();
    if (isClosed || _isDisposing || state.status != CallStatus.connecting) {
      return;
    }
    final profile = switch (result) {
      Success(value: final value) => value,
      Failure() => null,
    };
    if (profile == null) {
      _fail(
        result is Failure
            ? RealtimeCallFailureKind.unavailable
            : RealtimeCallFailureKind.notConfigured,
        stopResources: false,
      );
      return;
    }
    emit(state.copyWith(learningLanguage: profile.learningLanguage));

    final mode = selection?.mode ?? profile.conversationMode;
    _historyVoice = selection?.voice ?? CallVoiceType.male;
    _feedbackLanguage = profile.learningLanguage;
    _feedbackMode = mode;
    if (selection != null ||
        mode == ConversationMode.business ||
        _fetchEntitlement != null) {
      final fetchEntitlement = _fetchEntitlement;
      final entitlement = fetchEntitlement == null
          ? null
          : await fetchEntitlement();
      if (isClosed || _isDisposing || state.status != CallStatus.connecting) {
        return;
      }
      if (entitlement is! Success<Plan> ||
          !hasPremiumSubscription(entitlement.value)) {
        _fail(RealtimeCallFailureKind.notAuthorized, stopResources: false);
        return;
      }
    }

    try {
      _requestingMicrophonePermission = true;
      final MicrophonePermission permission;
      try {
        permission = await _audio.requestMicrophonePermission();
      } finally {
        _requestingMicrophonePermission = false;
      }
      if (isClosed || _isDisposing || state.status != CallStatus.connecting) {
        return;
      }
      if (permission != MicrophonePermission.granted) {
        _fail(
          permission == MicrophonePermission.permanentlyDenied
              ? RealtimeCallFailureKind.microphonePermissionPermanentlyDenied
              : RealtimeCallFailureKind.microphonePermissionDenied,
          stopResources: false,
        );
        return;
      }
      await _audio.open();
      if (isClosed || _isDisposing || state.status != CallStatus.connecting) {
        await _audio.close();
        return;
      }
    } on Object {
      if (!isClosed && state.status == CallStatus.connecting) {
        _fail(RealtimeCallFailureKind.audioUnavailable);
      }
      return;
    }
    await _events?.cancel();
    await _recordedAudio?.cancel();
    if (isClosed || _isDisposing || state.status != CallStatus.connecting) {
      return;
    }
    _recordedAudio = _audio.recordedAudio.listen((bytes) {
      if (state.status == CallStatus.active && state.isMicrophoneEnabled) {
        unawaited(sendAudio(bytes));
      }
    });
    _events = _client.events.listen(_handleEvent);
    _connectInFlight = true;
    try {
      await _client.connect(
        RealtimeCallRequest(
          learningLanguage: profile.learningLanguage,
          conversationMode: mode,
          voiceType: _historyVoice ?? CallVoiceType.male,
          collectFeedback: _preferences.feedback && feedbackRepository != null,
        ),
      );
    } on RealtimeCallException catch (error) {
      if (!isClosed && state.status == CallStatus.connecting) _fail(error.kind);
    } on Object {
      if (!isClosed && state.status == CallStatus.connecting) {
        _fail(RealtimeCallFailureKind.connection);
      }
    } finally {
      _connectInFlight = false;
      if (_historyWritesSealed) {
        unawaited(_closeClientAfterDeletionConnect());
      }
    }
  }

  Future<void> sendAudio(Uint8List bytes) async {
    if (state.status != CallStatus.active ||
        _isDisposing ||
        !_microphoneCanSend ||
        !state.isMicrophoneEnabled ||
        bytes.isEmpty) {
      return;
    }
    try {
      await _client.sendAudio(bytes);
    } on RealtimeCallException catch (error) {
      if (state.status == CallStatus.active && state.isMicrophoneEnabled) {
        _fail(error.kind);
      }
    } on Object {
      if (state.status == CallStatus.active && state.isMicrophoneEnabled) {
        _fail(RealtimeCallFailureKind.connection);
      }
    }
  }

  Future<void> setMicrophoneEnabled(bool enabled) {
    _microphoneSelectionTouched = true;
    return _setMicrophoneEnabled(enabled);
  }

  Future<void> _setMicrophoneEnabled(bool enabled) async {
    if (isClosed || _isDisposing || state.status != CallStatus.active) return;
    if (enabled == _desiredMicrophoneEnabled) {
      await _microphoneQueue;
      return;
    }
    _desiredMicrophoneEnabled = enabled;
    final revision = ++_microphoneRevision;
    Future<({Object error, StackTrace stack})?>? reset;
    if (!enabled) {
      _microphoneCanSend = false;
      final client = _client;
      if (client case final ManualCallMicrophoneLifecycle manual) {
        manual.prepareInputTurn();
      } else if (client case final CallMicrophoneLifecycle microphone) {
        reset = Future<void>.sync(microphone.resetMicrophone).then(
          (_) => null,
          onError: (Object error, StackTrace stack) =>
              (error: error, stack: stack),
        );
      }
    }
    try {
      await _controlMicrophone(() async {
        if (isClosed || _isDisposing || state.status != CallStatus.active) {
          return;
        }
        if (enabled) {
          if (revision != _microphoneRevision && !_desiredMicrophoneEnabled) {
            return;
          }
          if (!state.isMicrophoneEnabled) {
            await _applyMicrophoneOperation(_audio.startMicrophone, true);
          }
          if (!isClosed &&
              !_isDisposing &&
              state.status == CallStatus.active &&
              revision == _microphoneRevision &&
              _desiredMicrophoneEnabled) {
            _microphoneCanSend = true;
            final client = _client;
            if (client case final CallMicrophoneLifecycle microphone) {
              microphone.resumeMicrophone();
            }
          }
        } else {
          if (state.isMicrophoneEnabled) {
            await _applyMicrophoneOperation(_audio.stopMicrophone, false);
          }
          final resetFailure = await reset;
          if (resetFailure != null) {
            Error.throwWithStackTrace(resetFailure.error, resetFailure.stack);
          }
          final client = _client;
          if (state.status == CallStatus.active &&
              client is ManualCallMicrophoneLifecycle &&
              client is RealtimeCallTurnControl) {
            await (client as RealtimeCallTurnControl).finishInputTurn();
          }
        }
      });
      if (!enabled && state.status == CallStatus.active) {
        final client = _client;
        if (client is! ManualCallMicrophoneLifecycle &&
            client is RealtimeCallTurnControl) {
          await (client as RealtimeCallTurnControl).finishInputTurn();
        }
      }
    } on Object {
      if (!isClosed && !_isDisposing && state.status == CallStatus.active) {
        _fail(RealtimeCallFailureKind.audioUnavailable);
      }
    }
  }

  Future<void> _applyMicrophoneOperation(
    Future<void> Function() operation,
    bool expected,
  ) async {
    try {
      await operation();
    } finally {
      if (!isClosed) {
        emit(state.copyWith(isMicrophoneEnabled: _audio.isMicrophoneRecording));
      }
    }
    if (_audio.isMicrophoneRecording != expected) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    }
  }

  Future<void> _controlMicrophone(Future<void> Function() action) {
    final operation = _microphoneQueue.then((_) => action());
    _microphoneQueue = operation.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return operation;
  }

  Future<void> setSpeakerEnabled(bool enabled) async {
    if (isClosed ||
        _isDisposing ||
        state.status != CallStatus.active ||
        state.isSpeakerEnabled == enabled) {
      return;
    }

    emit(state.copyWith(isSpeakerEnabled: enabled));
    try {
      await _audio.setSpeakerEnabled(enabled);
    } on Object {
      // 出力先の切り替え失敗で通話は止めず、表示を元に戻す。
      if (!isClosed && state.isSpeakerEnabled == enabled) {
        emit(state.copyWith(isSpeakerEnabled: !enabled));
      }
    }
  }

  Future<bool> setDisplayPreferences({
    bool? subtitles,
    bool? translation,
  }) async {
    final preferences = callPreferences;
    if (preferences == null || state.preferencesSaving || isClosed) {
      return false;
    }
    final updated = (
      subtitles: subtitles ?? _preferences.subtitles,
      translation: translation ?? _preferences.translation,
      feedback: _preferences.feedback,
    );
    emit(state.copyWith(preferencesSaving: true));
    final result = await preferences.save(updated);
    if (isClosed || _isDisposing) return false;
    if (result is Success<void>) {
      _preferences = updated;
      emit(
        state.copyWith(
          subtitles: updated.subtitles,
          translation: updated.translation,
          preferencesSaving: false,
        ),
      );
      return true;
    } else {
      emit(state.copyWith(preferencesSaving: false));
      return false;
    }
  }

  Future<bool> openMicrophoneSettings() async {
    try {
      return await _audio.openMicrophoneSettings();
    } on Object {
      return false;
    }
  }

  void discardCallFeedback() {
    _feedbackMessages.clear();
    _feedbackSessionId = null;
  }

  /// このインスタンスの履歴・振り返り書込みを封止して完了を待つ。
  /// true は端末書込みの封止のみを示し、上流停止や精算を保証しない。
  Future<bool> prepareHistoryDeletion({
    Duration timeout = const Duration(seconds: 5),
  }) async {
    _historyWritesSealed = true;
    _historyMessages.clear();
    discardCallFeedback();
    if (_connectInFlight && !isClosed) {
      emit(state.copyWith(failure: RealtimeCallFailureKind.stopUnconfirmed));
    }
    if (!isClosed &&
        !_isDisposing &&
        state.status != CallStatus.ending &&
        state.status != CallStatus.ended) {
      unawaited(_endForHistoryDeletion());
    }
    final feedback = _feedbackSubmission;
    try {
      await Future.wait<void>([_historyQueue, ?feedback]).timeout(timeout);
      return !_historyFailed;
    } on Object {
      return false;
    }
  }

  Future<void> _endForHistoryDeletion() async {
    try {
      await endCall();
    } on Object {
      if (!isClosed) {
        emit(state.copyWith(failure: RealtimeCallFailureKind.stopUnconfirmed));
      }
    }
  }

  Future<void> _closeClient() {
    final operation = Future<void>.sync(_client.close);
    _pendingClientCloses.add(operation);
    unawaited(
      operation.then<void>(
        (_) => _pendingClientCloses.remove(operation),
        onError: (Object _, StackTrace _) {
          _pendingClientCloses.remove(operation);
        },
      ),
    );
    return operation;
  }

  Future<void> _closeClientAfterDeletionConnect() async {
    final pending = List<Future<void>>.of(_pendingClientCloses);
    await Future.wait<void>(
      pending.map(
        (operation) =>
            operation.then<void>((_) {}, onError: (Object _, StackTrace _) {}),
      ),
    );
    try {
      await _closeClient().timeout(const Duration(seconds: 100));
    } on Object {
      if (!isClosed) {
        emit(state.copyWith(failure: RealtimeCallFailureKind.stopUnconfirmed));
      }
    }
  }

  Future<bool> endCall() async {
    _durationTimer?.cancel();
    _microphoneCanSend = false;
    _desiredMicrophoneEnabled = false;
    _microphoneRevision++;
    if (state.status == CallStatus.ready) {
      emit(state.copyWith(status: CallStatus.ended));
      return true;
    }
    if (state.status == CallStatus.ended) {
      await _waitForHistory();
      await _submitCallFeedback();
      return !_historyFailed &&
          (!_historyWritesSealed ||
              (!_connectInFlight &&
                  state.failure != RealtimeCallFailureKind.stopUnconfirmed));
    }
    emit(state.copyWith(status: CallStatus.ending));
    var stopConfirmed = true;
    var audioFailed = false;
    try {
      await _stopAudio().timeout(const Duration(seconds: 5));
    } on Object {
      audioFailed = true;
    }
    try {
      await _closeClient().timeout(const Duration(seconds: 100));
    } on Object {
      stopConfirmed = false;
    }
    await _waitForHistory();
    final failure =
        state.failure == RealtimeCallFailureKind.stopUnconfirmed ||
            !stopConfirmed
        ? RealtimeCallFailureKind.stopUnconfirmed
        : audioFailed
        ? RealtimeCallFailureKind.audioUnavailable
        : _historyFailed
        ? RealtimeCallFailureKind.unavailable
        : state.failure;
    await _submitCallFeedback();
    final finalFailure =
        _historyWritesSealed &&
            (_connectInFlight ||
                state.failure == RealtimeCallFailureKind.stopUnconfirmed)
        ? RealtimeCallFailureKind.stopUnconfirmed
        : failure;
    if (!isClosed) {
      emit(
        state.copyWith(
          status: CallStatus.ended,
          isMicrophoneEnabled: audioFailed ? state.isMicrophoneEnabled : false,
          failure: finalFailure,
        ),
      );
    }
    return stopConfirmed &&
        !audioFailed &&
        !_historyFailed &&
        (!_historyWritesSealed ||
            finalFailure != RealtimeCallFailureKind.stopUnconfirmed);
  }

  Future<void> retryCallFeedback() => _submitCallFeedback();

  Future<void> _submitCallFeedback() {
    final existing = _feedbackSubmission;
    if (existing != null) return existing;
    if (_historyWritesSealed) return Future<void>.value();
    late final Future<void> submission;
    submission = _submitCallFeedbackOnce().whenComplete(() {
      if (identical(_feedbackSubmission, submission)) {
        _feedbackSubmission = null;
      }
    });
    _feedbackSubmission = submission;
    return submission;
  }

  Future<void> _submitCallFeedbackOnce() async {
    final repository = feedbackRepository;
    final date = _feedbackDate;
    final sessionId = _feedbackSessionId;
    final language = _feedbackLanguage;
    final mode = _feedbackMode;
    if (!_preferences.feedback ||
        repository == null ||
        date == null ||
        sessionId == null ||
        language == null ||
        mode == null) {
      _feedbackMessages.clear();
      return;
    }
    if (_feedbackMessages.length < 3) {
      _feedbackMessages.clear();
      _feedbackSessionId = null;
      if (!isClosed) emit(state.copyWith(feedbackInsufficient: true));
      return;
    }
    emit(state.copyWith(clearFeedbackUploadFailure: true));
    try {
      await repository.submitCallForDay(
        date: date,
        sessionId: sessionId,
        learningLanguage: language,
        conversationMode: mode,
        messages: List.unmodifiable(_feedbackMessages),
      );
      _feedbackMessages.clear();
      _feedbackSessionId = null;
    } on FeedbackFailure catch (failure) {
      if (failure == FeedbackFailure.insufficientMaterial) {
        _feedbackMessages.clear();
        _feedbackSessionId = null;
        if (!isClosed) emit(state.copyWith(feedbackInsufficient: true));
      } else if (!isClosed) {
        emit(state.copyWith(feedbackUploadFailed: true));
      }
    }
  }

  void _handleEvent(RealtimeCallEvent event) {
    if (isClosed ||
        _isDisposing ||
        _historyWritesSealed ||
        (state.status != CallStatus.connecting &&
            state.status != CallStatus.active)) {
      return;
    }
    switch (event) {
      case RealtimeCallConnected():
        if (state.status != CallStatus.connecting) return;
        _durationTimer?.cancel();
        emit(
          state.copyWith(
            status: CallStatus.active,
            isMicrophoneEnabled: false,
            elapsedSeconds: 0,
            clearFailure: true,
          ),
        );
        unawaited(_startAudio());
        _durationTimer = Timer.periodic(const Duration(seconds: 1), (_) {
          if (!isClosed && state.status == CallStatus.active) {
            emit(state.copyWith(elapsedSeconds: state.elapsedSeconds + 1));
          }
        });
      case RealtimeCallTranscript(:final role, :final text):
        _saveHistory(role, text);
        if (role == RealtimeCallRole.user) {
          final trimmed = text.trim();
          final totalLength = _feedbackMessages.fold<int>(
            0,
            (total, message) => total + message.length,
          );
          if (_preferences.feedback &&
              feedbackRepository != null &&
              trimmed.isNotEmpty &&
              _feedbackMessages.length < 120 &&
              totalLength + trimmed.length <= 12000) {
            _feedbackMessages.add(trimmed);
          }
        } else {
          emit(
            state.copyWith(
              latestText: text,
              speaker: role,
              safetyNotice: false,
            ),
          );
        }
      case RealtimeCallAudioChunk(:final bytes, :final playbackId):
        final epoch = _playbackEpoch;
        _playbackQueue = _playbackQueue.then(
          (_) => _playAudio(bytes, epoch, playbackId),
        );
      case RealtimeCallPlaybackInterrupted():
        emit(state.copyWith(clearText: true, clearSpeaker: true));
        final epoch = ++_playbackEpoch;
        _playbackQueue = _interruptPlayback(epoch);
      case RealtimeCallSafetyBlocked():
        emit(state.copyWith(safetyNotice: true));
      case RealtimeCallEnded():
        _durationTimer?.cancel();
        _microphoneCanSend = false;
        emit(state.copyWith(status: CallStatus.ended));
        unawaited(_stopAudioAfterFailure());
        unawaited(_submitCallFeedback());
      case RealtimeCallFailed(:final kind):
        _fail(kind);
    }
  }

  void _saveHistory(RealtimeCallRole role, String text) {
    if (_historyWritesSealed) return;
    final repository = historyRepository;
    final id = _historyId;
    final createdAt = _historyCreatedAt;
    final language = _feedbackLanguage;
    final mode = _feedbackMode;
    final voice = _historyVoice;
    if (repository == null ||
        id == null ||
        createdAt == null ||
        language == null ||
        mode == null ||
        voice == null ||
        text.trim().isEmpty) {
      return;
    }
    _historyMessages.add(
      CallHistoryMessage(
        id: createUniqueId(),
        role: role,
        text: text,
        createdAt: DateTime.now().toUtc(),
      ),
    );
    final snapshot = CallHistory(
      id: id,
      language: language,
      mode: mode,
      voice: voice,
      createdAt: createdAt,
      messages: List.unmodifiable(_historyMessages),
    );
    _historyQueue = _historyQueue
        .then((_) => repository.save(snapshot))
        .catchError((Object _) {
          _historyFailed = true;
          if (!isClosed && !_isDisposing && state.status == CallStatus.active) {
            _fail(RealtimeCallFailureKind.unavailable);
          } else if (!isClosed &&
              !_isDisposing &&
              state.status == CallStatus.ended) {
            emit(state.copyWith(failure: RealtimeCallFailureKind.unavailable));
          }
        });
  }

  Future<bool> _waitForHistory() async {
    try {
      await _historyQueue.timeout(const Duration(seconds: 5));
      return !_historyFailed;
    } on TimeoutException {
      _historyFailed = true;
      return false;
    }
  }

  void _fail(RealtimeCallFailureKind kind, {bool stopResources = true}) {
    if (isClosed || _isDisposing) return;
    _microphoneCanSend = false;
    _desiredMicrophoneEnabled = false;
    _microphoneRevision++;
    if (stopResources && usesOnDeviceSpeech) _clientRetired = true;
    _durationTimer?.cancel();
    emit(state.copyWith(status: CallStatus.failure, failure: kind));
    if (!stopResources) return;
    unawaited(_stopAudioAfterFailure());
    if (kind != RealtimeCallFailureKind.stopUnconfirmed) {
      unawaited(_closeClientAfterFailure());
    }
  }

  Future<void> _stopAudioAfterFailure() async {
    try {
      await _stopAudio();
    } on Object {
      if (!isClosed) {
        emit(state.copyWith(failure: RealtimeCallFailureKind.audioUnavailable));
      }
    }
  }

  Future<void> _closeClientAfterFailure() async {
    try {
      await _closeClient();
    } on Object {
      if (!isClosed) {
        emit(state.copyWith(failure: RealtimeCallFailureKind.stopUnconfirmed));
      }
    }
  }

  Future<void> _startAudio() async {
    try {
      await _audio.startPlayback();
      if (state.status != CallStatus.active || isClosed || _isDisposing) {
        await _audio.stopPlayback();
        return;
      }
      if (!_microphoneSelectionTouched) {
        await _setMicrophoneEnabled(true);
      }
    } on Object {
      if (!isClosed && !_isDisposing && state.status == CallStatus.active) {
        _fail(RealtimeCallFailureKind.audioUnavailable);
      }
    }
  }

  Future<void> _playAudio(Uint8List bytes, int epoch, int? playbackId) async {
    if (state.status != CallStatus.active || epoch != _playbackEpoch) return;
    final CallPlaybackLifecycle? playback = switch (_client) {
      final CallPlaybackLifecycle lifecycle => lifecycle,
      _ => null,
    };
    if (playbackId != null) playback?.playbackStarted(playbackId);
    try {
      await _audio.play(bytes);
    } on Object {
      if (!isClosed &&
          state.status == CallStatus.active &&
          epoch == _playbackEpoch) {
        _fail(RealtimeCallFailureKind.audioUnavailable);
      }
    } finally {
      if (playbackId != null) playback?.playbackFinished(playbackId);
    }
  }

  Future<void> _interruptPlayback(int epoch) async {
    try {
      await _audio.stopPlayback();
      if (!isClosed &&
          state.status == CallStatus.active &&
          epoch == _playbackEpoch) {
        await _audio.startPlayback();
        if (isClosed ||
            state.status != CallStatus.active ||
            epoch != _playbackEpoch) {
          await _audio.stopPlayback();
        }
      }
    } on Object {
      if (!isClosed &&
          state.status == CallStatus.active &&
          epoch == _playbackEpoch) {
        _fail(RealtimeCallFailureKind.audioUnavailable);
      }
    }
  }

  Future<void> _stopAudio() async {
    _playbackEpoch++;
    _microphoneCanSend = false;
    _microphoneRevision++;
    var failed = false;
    Future<void> stop(Future<void> Function() action) async {
      try {
        await action();
      } on Object {
        failed = true;
      }
    }

    await Future.wait([
      stop(
        () => _controlMicrophone(() async {
          await _applyMicrophoneOperation(_audio.stopMicrophone, false);
        }),
      ),
      stop(_audio.stopPlayback),
    ]);
    if (failed) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    }
  }

  @override
  Future<void> close() async {
    _isDisposing = true;
    _microphoneCanSend = false;
    _microphoneRevision++;
    _durationTimer?.cancel();
    _feedbackMessages.clear();
    await _events?.cancel();
    await _recordedAudio?.cancel();
    try {
      await _stopAudio().timeout(const Duration(seconds: 5));
    } on Object {
      if (!isClosed) {
        emit(state.copyWith(failure: RealtimeCallFailureKind.audioUnavailable));
      }
    }
    try {
      await _closeClient().timeout(const Duration(seconds: 100));
    } on Object {
      if (!isClosed) {
        emit(state.copyWith(failure: RealtimeCallFailureKind.stopUnconfirmed));
      }
    }
    try {
      await _playbackQueue.timeout(const Duration(seconds: 5));
    } on Object {
      if (!isClosed) {
        emit(state.copyWith(failure: RealtimeCallFailureKind.audioUnavailable));
      }
    }
    try {
      await _audio.close().timeout(const Duration(seconds: 5));
    } on Object {
      if (!isClosed) {
        emit(state.copyWith(failure: RealtimeCallFailureKind.audioUnavailable));
      }
    }
    if (!await _waitForHistory() && !isClosed) {
      emit(state.copyWith(failure: RealtimeCallFailureKind.unavailable));
    }
    await super.close();
    historyDeletionCoordinator?.unregister(this);
  }
}
