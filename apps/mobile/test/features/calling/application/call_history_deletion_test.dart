import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/calling/application/call_cubit.dart';
import 'package:halolang/features/calling/application/call_state.dart';
import 'package:halolang/features/calling/domain/call_consent_repository.dart';
import 'package:halolang/features/calling/domain/call_history_repository.dart';
import 'package:halolang/features/calling/domain/realtime_call_audio.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/setting/application/call_preferences_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/domain/call_preferences_repository.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';

void main() {
  test('保存中とキュー内の保存が完了するまで削除可能とせず遅延イベントを封止する', () async {
    final first = Completer<void>();
    final second = Completer<void>();
    final history = _History([first, second]);
    final client = _Client(blockClose: true);
    final feedback = _Feedback();
    final cubit = _createCubit(client, history, feedback);
    await cubit.startCall();
    await _flush();
    client.transcript('一つ目');
    client.transcript('二つ目');
    await _flush();
    expect(history.started.length, 1);

    var deletionCompleted = false;
    final deletion = cubit.prepareHistoryDeletion().then((result) {
      deletionCompleted = true;
      return result;
    });
    await _flush();
    expect(cubit.state.status, CallStatus.ending);
    expect(client.closeCount, 1);
    expect(deletionCompleted, isFalse);
    client.transcript('遅延発話');
    first.complete();
    await _flush();
    expect(history.started.length, 2);
    expect(deletionCompleted, isFalse);
    second.complete();
    expect(await deletion, isTrue);
    expect(client.closeComplete.isCompleted, isFalse);

    history.saved.clear();
    client.transcript('削除後の遅延発話');
    await cubit.retryCallFeedback();
    await cubit.startCall();
    await _flush();
    expect(history.saved, isEmpty);
    expect(history.started.length, 2);
    expect(feedback.submissionCount, 0);
    expect(client.connectCount, 1);
    client.closeComplete.complete();
    await cubit.close();
    await client.dispose();
  });

  test('保存が期限内に終わらないときは保留し、完了後の再確認を許す', () async {
    final pending = Completer<void>();
    final history = _History([pending]);
    final client = _Client();
    final cubit = _createCubit(client, history, _Feedback());
    await cubit.startCall();
    await _flush();
    client.transcript('保存中');
    await _flush();
    expect(
      await cubit.prepareHistoryDeletion(
        timeout: const Duration(milliseconds: 20),
      ),
      isFalse,
    );
    client.transcript('期限後の遅延発話');
    pending.complete();
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    expect(history.started.length, 1);
    await cubit.close();
    await client.dispose();
  });

  test('上流停止が失敗しても端末書込みが完了していれば削除を許す', () async {
    final client = _Client(failClose: true);
    final cubit = _createCubit(client, _History([]), _Feedback());
    await cubit.startCall();
    await _flush();
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    await _flush();
    expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);
    await cubit.startCall();
    expect(client.connectCount, 1);
    await cubit.close();
    await client.dispose();
  });

  test('削除開始前に蓄積した発話で新たな振り返り保存を開始しない', () async {
    final client = _Client();
    final feedback = _Feedback();
    final cubit = _createCubit(
      client,
      _History([]),
      feedback,
      feedbackEnabled: true,
    );
    await cubit.startCall();
    await _flush();
    for (final text in ['一つ目の発話', '二つ目の発話', '三つ目の発話']) {
      client.transcript(text);
    }
    await _flush();
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    await _flush();
    await cubit.retryCallFeedback();
    expect(feedback.submissionCount, 0);
    await cubit.close();
    await client.dispose();
  });

  test('既に実行中の振り返り保存が終わるまで削除可能としない', () async {
    final history = _History([]);
    final client = _Client();
    final feedback = _Feedback();
    final cubit = _createCubit(
      client,
      history,
      feedback,
      feedbackEnabled: true,
    );
    await cubit.startCall();
    await _flush();
    for (final text in ['一つ目の発話', '二つ目の発話', '三つ目の発話']) {
      client.transcript(text);
    }
    await _flush();
    final ending = cubit.endCall();
    await _flush();
    expect(feedback.submissionCount, 1);
    expect(
      await cubit.prepareHistoryDeletion(
        timeout: const Duration(milliseconds: 20),
      ),
      isFalse,
    );
    feedback.completion.complete(
      ConversationFeedback(
        scores: const {},
        hints: const [],
        createdAt: DateTime.now(),
      ),
    );
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    await ending;
    await cubit.retryCallFeedback();
    expect(feedback.submissionCount, 1);
    await cubit.close();
    await client.dispose();
  });

  test('Cubit終了後も進行中の振り返り保存を確認する', () async {
    final client = _Client();
    final feedback = _Feedback();
    final cubit = _createCubit(
      client,
      _History([]),
      feedback,
      feedbackEnabled: true,
    );
    await cubit.startCall();
    await _flush();
    for (final text in ['一つ目の発話', '二つ目の発話', '三つ目の発話']) {
      client.transcript(text);
    }
    await _flush();
    client.end();
    await _flush();
    expect(feedback.submissionCount, 1);
    await cubit.close();
    expect(
      await cubit.prepareHistoryDeletion(
        timeout: const Duration(milliseconds: 20),
      ),
      isFalse,
    );
    feedback.completion.complete(
      ConversationFeedback(
        scores: const {},
        hints: const [],
        createdAt: DateTime.now(),
      ),
    );
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    await client.dispose();
  });

  test('履歴の保存失敗があるときは削除可能としない', () async {
    final history = _History([])..fail = true;
    final client = _Client();
    final cubit = _createCubit(client, history, _Feedback());
    await cubit.startCall();
    await _flush();
    client.transcript('保存失敗');
    await _flush();
    expect(await cubit.prepareHistoryDeletion(), isFalse);
    await cubit.close();
    await client.dispose();
  });

  test('開始処理を待っている間の削除で接続と後続保存を封止する', () async {
    final profile = Completer<Result<Profile?>>();
    final client = _Client();
    final history = _History([]);
    final cubit = _createCubit(client, history, _Feedback(), profile: profile);
    final starting = cubit.startCall();
    await _flush();
    expect(cubit.state.status, CallStatus.connecting);
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    profile.complete(const Success(_profile));
    await starting;
    await cubit.startCall();
    expect(client.connectCount, 0);
    expect(history.started, isEmpty);
    await cubit.close();
    await client.dispose();
  });

  for (final blockFirstClose in [false, true]) {
    test('接続完了が遅れた場合も終了操作後に再停止する（最初の停止待ち: $blockFirstClose）', () async {
      final client = _DelayedConnectClient(blockFirstClose: blockFirstClose);
      final history = _History([]);
      final feedback = _Feedback();
      final cubit = _createCubit(client, history, feedback);
      final starting = cubit.startCall();
      await _flush();
      expect(client.connectCount, 1);
      expect(await cubit.prepareHistoryDeletion(), isTrue);
      await _flush();
      expect(client.closeCount, 1);
      expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);
      client.connectComplete.complete();
      await starting;
      await _flush();
      if (blockFirstClose) {
        expect(client.closeCount, 1);
        expect(client.upstreamConnected, isTrue);
        client.firstCloseComplete.complete();
      }
      await _flush();
      expect(client.closeCount, 2);
      expect(client.upstreamConnected, isFalse);
      expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);
      client.transcript('削除後の遅延発話');
      await cubit.retryCallFeedback();
      await cubit.startCall();
      await _flush();
      expect(history.saved, isEmpty);
      expect(feedback.submissionCount, 0);
      expect(client.connectCount, 1);
      await cubit.close();
      await client.dispose();
    });
  }

  test('通常終了の停止待ち中に削除しても遅延接続を再停止する', () async {
    final client = _DelayedConnectClient(blockFirstClose: true);
    final cubit = _createCubit(client, _History([]), _Feedback());
    final starting = cubit.startCall();
    await _flush();
    final ending = cubit.endCall();
    await _flush();
    expect(client.closeCount, 1);
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    client.connectComplete.complete();
    await starting;
    await _flush();
    expect(client.closeCount, 1);
    client.firstCloseComplete.complete();
    expect(await ending, isFalse);
    await _flush();
    expect(client.closeCount, 2);
    expect(client.upstreamConnected, isFalse);
    expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);
    await cubit.close();
    await client.dispose();
  });

  test('遅延接続が例外を返しても上流を再停止する', () async {
    final client = _DelayedConnectClient(
      blockFirstClose: false,
      failConnect: true,
    );
    final history = _History([]);
    final cubit = _createCubit(client, history, _Feedback());
    final starting = cubit.startCall();
    await _flush();
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    await _flush();
    client.connectComplete.complete();
    await starting;
    await _flush();
    expect(client.closeCount, 2);
    expect(client.upstreamConnected, isFalse);
    expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);
    expect(history.saved, isEmpty);
    await cubit.close();
    await client.dispose();
  });

  test('終了時の振り返り待ち中に削除しても停止未確認を維持する', () async {
    final client = _DelayedConnectClient(blockFirstClose: false);
    final feedback = _Feedback();
    final cubit = _createCubit(
      client,
      _History([]),
      feedback,
      feedbackEnabled: true,
    );
    final starting = cubit.startCall();
    await _flush();
    for (final text in ['一つ目の発話', '二つ目の発話', '三つ目の発話']) {
      client.transcript(text);
    }
    await _flush();
    final ending = cubit.endCall();
    await _flush();
    expect(feedback.submissionCount, 1);
    final deletion = cubit.prepareHistoryDeletion();
    feedback.completion.complete(
      ConversationFeedback(
        scores: const {},
        hints: const [],
        createdAt: DateTime.now(),
      ),
    );
    expect(await deletion, isTrue);
    expect(await ending, isFalse);
    expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);
    expect(await cubit.endCall(), isFalse);
    client.connectComplete.complete();
    await starting;
    await _flush();
    await cubit.close();
    await client.dispose();
  });

  test('遅延接続後の再停止に失敗しても端末封止を維持する', () async {
    final client = _DelayedConnectClient(
      blockFirstClose: false,
      failSecondClose: true,
    );
    final history = _History([]);
    final cubit = _createCubit(client, history, _Feedback());
    final starting = cubit.startCall();
    await _flush();
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    await _flush();
    client.connectComplete.complete();
    await starting;
    await _flush();
    expect(client.closeCount, 2);
    expect(client.upstreamConnected, isTrue);
    expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);
    client.transcript('遅延発話');
    await cubit.startCall();
    await _flush();
    expect(history.saved, isEmpty);
    expect(client.connectCount, 1);
    await cubit.close();
    await client.dispose();
  });

  test('Cubit破棄後に遅延接続が成立しても再停止する', () async {
    final client = _DelayedConnectClient(blockFirstClose: false);
    final history = _History([]);
    final cubit = _createCubit(client, history, _Feedback());
    final starting = cubit.startCall();
    await _flush();
    expect(await cubit.prepareHistoryDeletion(), isTrue);
    await _flush();
    await cubit.close();
    final closeCount = client.closeCount;
    client.connectComplete.complete();
    await starting;
    await _flush();
    expect(client.closeCount, closeCount + 1);
    expect(client.upstreamConnected, isFalse);
    expect(history.saved, isEmpty);
    await client.dispose();
  });
}

Future<void> _flush() => Future<void>.delayed(Duration.zero);

const Profile _profile = (
  displayName: 'Alex',
  learningLanguage: LearningLanguage.en,
  conversationMode: ConversationMode.daily,
  occupation: null,
);

CallCubit _createCubit(
  _Client client,
  _History history,
  _Feedback feedback, {
  bool feedbackEnabled = false,
  Completer<Result<Profile?>>? profile,
}) => CallCubit(
  client,
  LoadProfileUseCase(_ProfileRepository(profile)),
  _Audio(),
  usesQwenValidation: true,
  consentRepository: _Consent(),
  historyRepository: history,
  feedbackRepository: feedback,
  callPreferences: CallPreferencesUseCase(_Preferences(feedbackEnabled)),
);

class _Client implements RealtimeCallClient {
  _Client({this.blockClose = false, this.failClose = false});

  final bool blockClose;
  final bool failClose;
  final closeComplete = Completer<void>();
  final _events = StreamController<RealtimeCallEvent>.broadcast();
  int connectCount = 0;
  int closeCount = 0;

  @override
  Stream<RealtimeCallEvent> get events => _events.stream;

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    connectCount++;
    _events.add(const RealtimeCallConnected());
  }

  void transcript(String text) => _events.add(
    RealtimeCallTranscript(role: RealtimeCallRole.user, text: text),
  );

  void end() => _events.add(const RealtimeCallEnded());

  @override
  Future<void> close() async {
    closeCount++;
    if (failClose) throw StateError('上流停止失敗');
    if (blockClose) await closeComplete.future;
  }

  @override
  Future<void> sendAudio(Uint8List bytes) async {}

  Future<void> dispose() => _events.close();
}

class _DelayedConnectClient extends _Client {
  _DelayedConnectClient({
    required this.blockFirstClose,
    this.failConnect = false,
    this.failSecondClose = false,
  });

  final bool blockFirstClose;
  final bool failConnect;
  final bool failSecondClose;
  final connectComplete = Completer<void>();
  final firstCloseComplete = Completer<void>();
  bool upstreamConnected = false;

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    connectCount++;
    await connectComplete.future;
    upstreamConnected = true;
    if (failConnect) throw StateError('接続失敗');
    _events.add(const RealtimeCallConnected());
  }

  @override
  Future<void> close() async {
    closeCount++;
    if (blockFirstClose && closeCount == 1) {
      await firstCloseComplete.future;
    }
    if (failSecondClose && closeCount == 2) throw StateError('再停止失敗');
    upstreamConnected = false;
  }
}

class _History implements CallHistoryRepository {
  _History(this.blocks);
  final List<Completer<void>> blocks;
  final started = <CallHistory>[];
  final saved = <CallHistory>[];
  bool fail = false;

  @override
  Future<void> save(CallHistory history) async {
    started.add(history);
    if (blocks.isNotEmpty) await blocks.removeAt(0).future;
    if (fail) throw StateError('保存失敗');
    saved.add(history);
  }
}

class _Feedback implements FeedbackRepository {
  final completion = Completer<ConversationFeedback>();
  int submissionCount = 0;

  @override
  Future<ConversationFeedback> submitCallForDay({
    required DateTime date,
    required String sessionId,
    required LearningLanguage learningLanguage,
    required ConversationMode conversationMode,
    required List<String> messages,
  }) {
    submissionCount++;
    return completion.future;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Audio implements RealtimeCallAudio {
  bool recording = false;
  @override
  bool get isMicrophoneRecording => recording;
  @override
  Stream<Uint8List> get recordedAudio => const Stream.empty();
  @override
  Future<MicrophonePermission> requestMicrophonePermission() async =>
      MicrophonePermission.granted;
  @override
  Future<void> open() async {}
  @override
  Future<void> startMicrophone() async => recording = true;
  @override
  Future<void> stopMicrophone() async => recording = false;
  @override
  Future<void> startPlayback() async {}
  @override
  Future<void> stopPlayback() async {}
  @override
  Future<void> close() async {}
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Consent implements CallConsentRepository {
  @override
  Future<Result<bool>> hasCurrentConsent() async => const Success(true);
  @override
  Future<Result<void>> acceptCurrentNotice() async => const Success(null);
}

class _Preferences implements CallPreferencesRepository {
  _Preferences(this.feedback);
  final bool feedback;
  @override
  Future<Result<CallPreferences>> load() async =>
      Success((subtitles: true, translation: false, feedback: feedback));
  @override
  Future<Result<void>> save(CallPreferences preferences) async =>
      const Success(null);
}

class _ProfileRepository implements ProfileRepository {
  _ProfileRepository(this.pending);
  final Completer<Result<Profile?>>? pending;
  @override
  Future<Result<Profile?>> load() {
    final result = pending;
    return result == null
        ? Future.value(const Success(_profile))
        : result.future;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
