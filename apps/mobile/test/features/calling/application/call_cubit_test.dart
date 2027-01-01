import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/app/router/app_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/features/calling/application/call_cubit.dart';
import 'package:halolang/features/calling/application/call_history_deletion_coordinator.dart';
import 'package:halolang/features/calling/application/call_state.dart';
import 'package:halolang/features/calling/data/on_device_call_client.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/domain/call_consent_repository.dart';
import 'package:halolang/features/calling/domain/call_history_repository.dart';
import 'package:halolang/features/calling/domain/call_history_deletion_hold_store.dart';
import 'package:halolang/features/calling/domain/realtime_call_audio.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/calling/domain/text_call_api.dart';
import 'package:halolang/features/calling/presentation/pages/call_screen.dart';
import 'package:halolang/features/chat/application/delete_chat_history_use_case.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/application/call_preferences_use_case.dart';
import 'package:halolang/features/setting/data/local_call_preferences_repository.dart';
import 'package:halolang/features/setting/domain/call_preferences_repository.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/l10n/app_localizations.dart';

import '../../../support/entitlement_test_support.dart';
import '../../../support/startup_test_support.dart';

void main() {
  test('手動確定は録音停止後に行い、振り返り設定に関係なく履歴を保存する', () async {
    final audio = _FakeRealtimeCallAudio();
    final client = _ExplicitMockCallClient(audio);
    final history = _RecordingCallHistory();
    final consent = _FakeCallConsentRepository()..accepted = true;
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      audio,
      historyRepository: history,
      consentRepository: consent,
    );
    await cubit.startCall();
    await Future<void>.delayed(Duration.zero);
    await cubit.setMicrophoneEnabled(false);
    expect(client.actions, ['prepare', 'commit']);
    client.emit(
      const RealtimeCallTranscript(role: RealtimeCallRole.user, text: '入力'),
    );
    client.emit(
      const RealtimeCallTranscript(
        role: RealtimeCallRole.assistant,
        text: '応答',
      ),
    );
    await Future<void>.delayed(Duration.zero);
    expect(history.saved.last.messages.map((message) => message.text), [
      '入力',
      '応答',
    ]);
    expect(cubit.state.latestText, '応答');
    await cubit.close();
  });

  test('手動通話で履歴保存先がない場合は接続しない', () async {
    final audio = _FakeRealtimeCallAudio();
    final client = _ExplicitMockCallClient(audio);
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      audio,
      consentRepository: _FakeCallConsentRepository()..accepted = true,
    );
    await cubit.startCall();
    expect(client.connectCount, 0);
    expect(cubit.state.status, CallStatus.failure);
    await cubit.close();
  });

  for (final onDevice in [true, false]) {
    test('履歴保存先がない検証通話はマイクや接続を開始しない（端末内音声: $onDevice）', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
        usesOnDeviceSpeech: onDevice,
        usesQwenValidation: !onDevice,
        consentRepository: _FakeCallConsentRepository()..accepted = true,
      );
      await cubit.startCall();
      expect(cubit.state.status, CallStatus.failure);
      expect(cubit.state.failure, RealtimeCallFailureKind.unavailable);
      expect(audio.permissionRequestCount, 0);
      expect(audio.openCount, 0);
      expect(client.connectCount, 0);
      await cubit.close();
    });

    test('履歴保存先があれば検証通話の両者の発話を保存する（端末内音声: $onDevice）', () async {
      final client = _FakeRealtimeCallClient();
      final history = _RecordingCallHistory();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        _FakeRealtimeCallAudio(),
        usesOnDeviceSpeech: onDevice,
        usesQwenValidation: !onDevice,
        historyRepository: history,
        consentRepository: _FakeCallConsentRepository()..accepted = true,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      client.emit(
        const RealtimeCallTranscript(role: RealtimeCallRole.user, text: '入力'),
      );
      client.emit(
        const RealtimeCallTranscript(
          role: RealtimeCallRole.assistant,
          text: '応答',
        ),
      );
      await Future<void>.delayed(Duration.zero);
      expect(client.connectCount, 1);
      expect(history.saved.last.messages.map((message) => message.role), [
        RealtimeCallRole.user,
        RealtimeCallRole.assistant,
      ]);
      expect(cubit.state.latestText, '応答');
      await cubit.close();
    });
  }

  test('履歴の保存失敗では通話を停止し障害を示す', () async {
    final audio = _FakeRealtimeCallAudio();
    final client = _ExplicitMockCallClient(audio);
    final history = _RecordingCallHistory()..fail = true;
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      audio,
      historyRepository: history,
      consentRepository: _FakeCallConsentRepository()..accepted = true,
    );
    await cubit.startCall();
    await Future<void>.delayed(Duration.zero);
    client.emit(
      const RealtimeCallTranscript(role: RealtimeCallRole.user, text: '入力'),
    );
    await Future<void>.delayed(Duration.zero);
    expect(cubit.state.status, CallStatus.failure);
    expect(cubit.state.failure, RealtimeCallFailureKind.unavailable);
    await cubit.close();
  });

  test('削除中に遅れて成立した接続は先行する停止完了後に再停止する', () async {
    final client = _DelayedConnectCallClient(blockFirstClose: true);
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
    );
    final starting = cubit.startCall();
    for (var attempt = 0; attempt < 10 && client.connectCount == 0; attempt++) {
      await Future<void>.delayed(Duration.zero);
    }
    expect(client.connectCount, 1);

    final deletion = cubit.prepareHistoryDeletion();
    await Future<void>.delayed(Duration.zero);
    expect(client.closeCount, 1);
    expect(await deletion, isTrue);

    client.connectComplete.complete();
    await starting;
    await Future<void>.delayed(Duration.zero);
    expect(client.closeCount, 1);
    expect(client.upstreamConnected, isTrue);

    client.firstCloseComplete.complete();
    await Future<void>.delayed(Duration.zero);
    await Future<void>.delayed(Duration.zero);
    expect(client.closeCount, 2);
    expect(client.upstreamConnected, isFalse);
    expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);
    await cubit.close();
    await client.dispose();
  });

  test('削除後の遅延接続を再停止できなくても履歴封止を維持する', () async {
    final client = _DelayedConnectCallClient(failSecondClose: true);
    final history = _RecordingCallHistory();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: history,
    );
    final starting = cubit.startCall();
    for (var attempt = 0; attempt < 10 && client.connectCount == 0; attempt++) {
      await Future<void>.delayed(Duration.zero);
    }
    expect(client.connectCount, 1);
    expect(await cubit.prepareHistoryDeletion(), isTrue);

    client.connectComplete.complete();
    await starting;
    await Future<void>.delayed(Duration.zero);
    await Future<void>.delayed(Duration.zero);
    expect(client.closeCount, 2);
    expect(client.upstreamConnected, isTrue);
    expect(cubit.state.failure, RealtimeCallFailureKind.stopUnconfirmed);

    await cubit.startCall();
    expect(client.connectCount, 1);
    expect(history.saved, isEmpty);
    await cubit.close();
    await client.dispose();
  });

  test('削除中に通話保留が必要になった後は別Cubitからの新規通話を拒否する', () async {
    final holdStore = _MemoryCallHistoryDeletionHoldStore();
    final coordinator = CallHistoryDeletionCoordinator(holdStore);
    final sessions = _RecordingChatSessionRepository();
    final activeClient = _FakeRealtimeCallClient();
    final activeCubit = CallCubit(
      activeClient,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      historyDeletionCoordinator: coordinator,
    );
    await activeCubit.startCall();
    await Future<void>.delayed(Duration.zero);

    await DeleteChatHistoryUseCase(
      sessions,
      callHistoryDeletionCoordinator: coordinator,
    ).call();

    final blockedClient = _FakeRealtimeCallClient();
    final blockedCubit = CallCubit(
      blockedClient,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      historyDeletionCoordinator: coordinator,
    );
    await blockedCubit.startCall();

    expect(holdStore.blocked, isTrue);
    expect(sessions.removedAll, isTrue);
    expect(blockedClient.connectCount, 0);
    expect(blockedCubit.state.status, CallStatus.failure);
    await activeCubit.close();
    await blockedCubit.close();
  });

  test('通話保留の読取に失敗したとき、新規接続を開始せず障害を示す', () async {
    final coordinator = CallHistoryDeletionCoordinator(
      _MemoryCallHistoryDeletionHoldStore()..failRead = true,
    );
    final client = _FakeRealtimeCallClient();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      historyDeletionCoordinator: coordinator,
    );

    await cubit.startCall();

    expect(client.connectCount, 0);
    expect(cubit.state.status, CallStatus.failure);
    await cubit.close();
  });

  test('旧通話設定だけでは音声送信を有効にしない', () async {
    final dependencies = createDependencies();
    expect(
      dependencies<RealtimeCallClient>(),
      isA<UnavailableRealtimeCallClient>(),
    );
    await dependencies.reset();
  });

  testWidgets('端末内通話を注入したとき、旧通話 API がなくても通話ルートを登録する', (tester) async {
    final dependencies = createDependencies(
      onDeviceCallApi: _UnusedTextCallApi(),
      onDeviceSpeechFactory: () => throw StateError('テストでは使用しない'),
    );
    final startup = dependencies<StartupBloc>();
    final router = createAppRouter(dependencies, startup);
    addTearDown(() async {
      router.dispose();
      await startup.close();
      await dependencies.reset();
    });
    final paths = router.configuration.routes.whereType<GoRoute>().map(
      (route) => route.path,
    );
    expect(paths, contains('/calls/random'));
    expect(paths, contains('/calls/selected'));
  });

  test('遅延読み込みの音声処理を登録し、起動時にはモデルを読み込まない', () async {
    var loads = 0;
    final dependencies = createDependencies(
      onDeviceCallApi: _UnusedTextCallApi(),
      onDeviceSpeechLoader: () async {
        loads++;
        throw StateError('テストでは使用しない');
      },
    );
    final cubit = dependencies<CallCubit>();
    expect(cubit.usesOnDeviceSpeech, isTrue);
    expect(loads, 0);
    await cubit.close();
    await dependencies.reset();
  });

  testWidgets('端末内通話の開始確認に音声とテキストの扱いを表示する', (tester) async {
    final cubit = CallCubit(
      _FakeRealtimeCallClient(),
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      usesOnDeviceSpeech: true,
      consentRepository: _FakeCallConsentRepository(),
    );
    addTearDown(cubit.close);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    await tester.tap(find.widgetWithText(FilledButton, '通話を開始'));
    await tester.pumpAndSettle();
    final dialog = find.byType(AlertDialog);
    expect(dialog, findsOneWidget);
    final l10n = AppLocalizations.of(tester.element(dialog));
    expect(find.text(l10n.videoCallOnDeviceNotice), findsOneWidget);
    expect(
      find.widgetWithText(FilledButton, l10n.videoCallConsentAgree),
      findsOneWidget,
    );
    await tester.tap(find.widgetWithText(TextButton, l10n.videoCallCancel));
    await tester.pumpAndSettle();
  });

  testWidgets('Qwen 検証通話では専用の送信先を表示して同意を求める', (tester) async {
    final client = _FakeRealtimeCallClient();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      usesQwenValidation: true,
      consentRepository: _FakeCallConsentRepository(),
    );
    addTearDown(cubit.close);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    await tester.tap(find.widgetWithText(FilledButton, '通話を開始'));
    await tester.pumpAndSettle();
    final l10n = AppLocalizations.of(tester.element(find.byType(AlertDialog)));
    expect(find.text(l10n.videoCallQwenValidationNotice), findsOneWidget);
    expect(find.text(l10n.videoCallRealtimeNotice), findsNothing);
    expect(client.connectCount, 0);
    await tester.tap(find.widgetWithText(TextButton, l10n.videoCallCancel));
    await tester.pumpAndSettle();
  });

  testWidgets('同意を保存できないとき、通話を開始しない', (tester) async {
    final client = _FakeRealtimeCallClient();
    final consent = _FakeCallConsentRepository()..failWrites = true;
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      usesOnDeviceSpeech: true,
      consentRepository: consent,
    );
    addTearDown(cubit.close);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    await tester.tap(find.widgetWithText(FilledButton, '通話を開始'));
    await tester.pumpAndSettle();
    final l10n = AppLocalizations.of(tester.element(find.byType(AlertDialog)));
    await tester.tap(
      find.widgetWithText(FilledButton, l10n.videoCallConsentAgree),
    );
    await tester.pump();
    expect(client.connectCount, 0);
    expect(consent.accepted, isFalse);
    expect(find.text('通話サービスを現在利用できません。'), findsOneWidget);
  });

  testWidgets('同意すると保存後に通話を開始する', (tester) async {
    final client = _FakeRealtimeCallClient();
    final consent = _FakeCallConsentRepository();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      usesOnDeviceSpeech: true,
      consentRepository: consent,
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    await tester.tap(find.widgetWithText(FilledButton, '通話を開始'));
    await tester.pumpAndSettle();
    final l10n = AppLocalizations.of(tester.element(find.byType(AlertDialog)));
    await tester.tap(
      find.widgetWithText(FilledButton, l10n.videoCallConsentAgree),
    );
    await tester.pumpAndSettle();
    expect(consent.accepted, isTrue);
    expect(client.connectCount, 1);
    await tester.runAsync(cubit.close);
  });

  test('同意リポジトリがない端末内通話はマイクや接続を開始しない', () async {
    final client = _FakeRealtimeCallClient();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      usesOnDeviceSpeech: true,
    );
    await cubit.startCall();
    expect(cubit.state.status, CallStatus.failure);
    expect(client.connectCount, 0);
    await cubit.close();
  });

  testWidgets('同意済みなら次の通話開始時に告知を再表示しない', (tester) async {
    final client = _FakeRealtimeCallClient();
    final consent = _FakeCallConsentRepository()..accepted = true;
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      historyRepository: _RecordingCallHistory(),
      usesOnDeviceSpeech: true,
      consentRepository: consent,
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    await tester.tap(find.widgetWithText(FilledButton, '通話を開始'));
    await tester.pump();
    expect(find.byType(AlertDialog), findsNothing);
    expect(client.connectCount, 1);
    await tester.runAsync(cubit.close);
  });

  test('利用者の認識テキストを状態に反映せず AI 字幕を維持する', () async {
    final client = _FakeRealtimeCallClient();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
    );
    await cubit.startCall();
    await Future<void>.delayed(Duration.zero);
    client.emit(
      const RealtimeCallTranscript(
        role: RealtimeCallRole.assistant,
        text: 'assistant',
      ),
    );
    client.emit(
      const RealtimeCallTranscript(
        role: RealtimeCallRole.user,
        text: 'private',
      ),
    );
    await Future<void>.delayed(Duration.zero);
    expect(cubit.state.latestText, 'assistant');
    expect(cubit.state.speaker, RealtimeCallRole.assistant);
    client.emit(const RealtimeCallPlaybackInterrupted());
    await Future<void>.delayed(Duration.zero);
    expect(cubit.state.latestText, isNull);
    await cubit.close();
  });

  test('字幕設定を保存すると通話開始時に反映し振り返り設定を保持する', () async {
    final repository = LocalCallPreferencesRepository(
      SecureSettingsStore(TestSecureStorage()),
    );
    await repository.save((
      subtitles: false,
      translation: true,
      feedback: true,
    ));
    final cubit = CallCubit(
      _FakeRealtimeCallClient(),
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      callPreferences: CallPreferencesUseCase(repository),
    );
    await cubit.startCall();
    await Future<void>.delayed(Duration.zero);
    expect(cubit.state.subtitles, false);
    expect(
      await cubit.setDisplayPreferences(subtitles: true, translation: false),
      true,
    );
    final stored = await repository.load() as Success<CallPreferences>;
    expect(stored.value, (subtitles: true, translation: false, feedback: true));
    await cubit.close();
  });

  test('振り返りの明示設定と保存先の両方がある場合だけ文字起こしを要求する', () async {
    final preferences = LocalCallPreferencesRepository(
      SecureSettingsStore(TestSecureStorage()),
    );
    final feedback = _PendingCallFeedbackRepository();
    for (final (enabled, withRepository) in [
      (false, true),
      (true, false),
      (true, true),
    ]) {
      await preferences.save((
        subtitles: false,
        translation: false,
        feedback: enabled,
      ));
      final client = _FakeRealtimeCallClient();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        _FakeRealtimeCallAudio(),
        callPreferences: CallPreferencesUseCase(preferences),
        feedbackRepository: withRepository ? feedback : null,
      );
      await cubit.startCall();
      expect(client.request?.collectFeedback, enabled && withRepository);
      await cubit.close();
    }
  });

  test('分析用発話を破棄した場合は終了後にも送信しない', () async {
    final preferences = LocalCallPreferencesRepository(
      SecureSettingsStore(TestSecureStorage()),
    );
    await preferences.save((
      subtitles: false,
      translation: false,
      feedback: true,
    ));
    final feedback = _PendingCallFeedbackRepository();
    final client = _FakeRealtimeCallClient();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      callPreferences: CallPreferencesUseCase(preferences),
      feedbackRepository: feedback,
    );
    await cubit.startCall();
    await Future<void>.delayed(Duration.zero);
    for (final text in [
      'First sample sentence.',
      'Second sample sentence.',
      'Third sample sentence.',
    ]) {
      client.emit(
        RealtimeCallTranscript(role: RealtimeCallRole.user, text: text),
      );
    }
    await Future<void>.delayed(Duration.zero);
    cubit.discardCallFeedback();
    await cubit.endCall();
    expect(feedback.submissionCount, 0);
    expect(cubit.state.feedbackInsufficient, isFalse);
    await cubit.close();
  });

  test('振り返りが有効でも発話が不足するときは生成せず不足を示す', () async {
    final preferences = LocalCallPreferencesRepository(
      SecureSettingsStore(TestSecureStorage()),
    );
    await preferences.save((
      subtitles: false,
      translation: false,
      feedback: true,
    ));
    final feedback = _PendingCallFeedbackRepository();
    final client = _FakeRealtimeCallClient();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      callPreferences: CallPreferencesUseCase(preferences),
      feedbackRepository: feedback,
    );
    await cubit.startCall();
    await Future<void>.delayed(Duration.zero);
    client.emit(
      const RealtimeCallTranscript(role: RealtimeCallRole.user, text: 'Short.'),
    );
    await Future<void>.delayed(Duration.zero);
    await cubit.endCall();
    expect(feedback.submissionCount, 0);
    expect(cubit.state.feedbackInsufficient, isTrue);
    await cubit.close();
  });

  test('通話終了イベントと手動終了は同じ日別フィードバック送信を待つ', () async {
    final client = _FakeRealtimeCallClient();
    final feedbackRepository = _PendingCallFeedbackRepository();
    final preferencesRepository = LocalCallPreferencesRepository(
      SecureSettingsStore(TestSecureStorage()),
    );
    await preferencesRepository.save((
      subtitles: true,
      translation: false,
      feedback: true,
    ));
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      callPreferences: CallPreferencesUseCase(preferencesRepository),
      feedbackRepository: feedbackRepository,
    );

    await cubit.startCall();
    await Future<void>.delayed(Duration.zero);
    client.emit(
      const RealtimeCallTranscript(
        role: RealtimeCallRole.user,
        text: 'I like this place because it feels peaceful.',
      ),
    );
    client.emit(
      const RealtimeCallTranscript(
        role: RealtimeCallRole.user,
        text: 'The quiet atmosphere helps me focus.',
      ),
    );
    client.emit(
      const RealtimeCallTranscript(
        role: RealtimeCallRole.user,
        text: 'I would like to visit this place again.',
      ),
    );
    await Future<void>.delayed(Duration.zero);
    client.emit(const RealtimeCallEnded());
    await Future<void>.delayed(Duration.zero);
    expect(feedbackRepository.submissionCount, 1);

    var endCompleted = false;
    final manualEnd = cubit.endCall().then((_) => endCompleted = true);
    await Future<void>.delayed(Duration.zero);
    expect(endCompleted, isFalse);

    feedbackRepository.completion.complete(
      ConversationFeedback(
        scores: {for (final axis in FeedbackAxis.values) axis: 3},
        hints: const [],
        createdAt: DateTime.now(),
      ),
    );
    await manualEnd;
    expect(endCompleted, isTrue);
    expect(feedbackRepository.submissionCount, 1);
    await cubit.close();
  });

  testWidgets('字幕画面は AI 応答のみ表示し字幕オフで隠す', (tester) async {
    final client = _FakeRealtimeCallClient();
    final repository = LocalCallPreferencesRepository(
      SecureSettingsStore(TestSecureStorage()),
    );
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(),
      callPreferences: CallPreferencesUseCase(repository),
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    await cubit.startCall();
    await tester.pump();
    client.emit(
      const RealtimeCallTranscript(
        role: RealtimeCallRole.assistant,
        text: 'assistant caption',
      ),
    );
    client.emit(
      const RealtimeCallTranscript(
        role: RealtimeCallRole.user,
        text: 'private speech',
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.text('assistant caption'), findsOneWidget);
    expect(find.text('private speech'), findsNothing);
    final l10n = AppLocalizations.of(tester.element(find.byType(CallScreen)));
    expect(find.text(l10n.videoCallTranslationUnavailable), findsOneWidget);
    await tester.tap(find.widgetWithText(FilterChip, '字幕'));
    await tester.pump();
    await tester.pump();
    expect(find.text('assistant caption'), findsNothing);
    await tester.runAsync(cubit.close);
  });

  testWidgets('接続中は狭い画面でもプログレスを円形で表示する', (tester) async {
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final permission = Completer<bool>();
    final cubit = CallCubit(
      _FakeRealtimeCallClient(),
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(permission: permission.future),
      historyRepository: _RecordingCallHistory(),
      usesOnDeviceSpeech: true,
      consentRepository: _FakeCallConsentRepository()..accepted = true,
    );
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    final starting = cubit.startCall();
    tester.view.physicalSize = const Size(320, 400);
    tester.view.devicePixelRatio = 1;
    await tester.pump();
    final progress = find.byType(CircularProgressIndicator);
    expect(progress, findsOneWidget);
    expect(tester.getSize(progress), const Size(36, 36));
    expect(tester.takeException(), isNull);
    permission.complete(false);
    await starting;
    tester.view.resetPhysicalSize();
    tester.view.resetDevicePixelRatio();
    await tester.pump();
    await cubit.close();
  });

  testWidgets('権限ダイアログ中の非アクティブは許容し、背景移行では通話を終了する', (tester) async {
    final permission = Completer<bool>();
    final client = _FakeRealtimeCallClient();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      _FakeRealtimeCallAudio(permission: permission.future),
      historyRepository: _RecordingCallHistory(),
      usesOnDeviceSpeech: true,
      consentRepository: _FakeCallConsentRepository()..accepted = true,
    );
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    final starting = cubit.startCall();
    await tester.pump();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    expect(cubit.state.status, CallStatus.connecting);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await tester.pump();
    expect(cubit.state.status, CallStatus.ended);
    permission.complete(true);
    await starting;
    expect(client.connectCount, 0);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    final closing = cubit.close();
    await tester.pump();
    await closing;
  });

  testWidgets('マイクが恒久拒否されたとき、明示操作で設定を開く', (tester) async {
    final audio = _FakeRealtimeCallAudio(permanentlyDenied: true);
    final client = _FakeRealtimeCallClient();
    final cubit = CallCubit(
      client,
      LoadProfileUseCase(_FakeProfileRepository()),
      audio,
      historyRepository: _RecordingCallHistory(),
      usesOnDeviceSpeech: true,
      consentRepository: _FakeCallConsentRepository()..accepted = true,
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    await cubit.startCall();
    await tester.pump();
    expect(client.connectCount, 0);
    expect(find.text('端末の設定を開く'), findsOneWidget);
    await tester.tap(find.text('端末の設定を開く'));
    await tester.pump();
    expect(audio.settingsOpenCount, 1);
    final closing = cubit.close();
    await tester.pump();
    await closing;
  });

  testWidgets('設定画面を開けないとき、手動での変更を案内する', (tester) async {
    final audio = _FakeRealtimeCallAudio(
      permanentlyDenied: true,
      settingsOpenResult: false,
    );
    final cubit = CallCubit(
      _FakeRealtimeCallClient(),
      LoadProfileUseCase(_FakeProfileRepository()),
      audio,
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(value: cubit, child: const CallScreen()),
      ),
    );
    await cubit.startCall();
    await tester.pump();
    await tester.tap(find.text('端末の設定を開く'));
    await tester.pump();
    expect(find.text('設定画面を開けませんでした。端末の設定からマイクを許可してください。'), findsOneWidget);
    final closing = cubit.close();
    await tester.pump();
    await closing;
  });

  group('CallCubit', () {
    for (final (plan, canConnect) in [
      (Plan.premium, true),
      (Plan.standard, false),
      (Plan.free, false),
      (null, false),
    ]) {
      test('$plan の女性の声・ビジネス通話を利用権に応じて処理する', () async {
        final client = _FakeRealtimeCallClient();
        final audio = _FakeRealtimeCallAudio();
        final cubit = CallCubit(
          client,
          LoadProfileUseCase(_FakeProfileRepository()),
          audio,
          fetchEntitlement: testFetchEntitlement(plan),
        );
        addTearDown(cubit.close);

        await cubit.startCall(
          selection: (
            mode: ConversationMode.business,
            voice: CallVoiceType.female,
          ),
        );

        if (canConnect) {
          expect(client.request?.voiceType, CallVoiceType.female);
          expect(client.request?.conversationMode, ConversationMode.business);
        } else {
          expect(client.request, isNull);
          expect(audio.openCount, 0);
          expect(cubit.state.failure, RealtimeCallFailureKind.notAuthorized);
        }
      });
    }

    test('connects audio after permission and connection succeed', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      addTearDown(cubit.close);

      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);

      expect(cubit.state.status, CallStatus.active);
      expect(cubit.state.isMicrophoneEnabled, isTrue);
      expect(audio.openCount, 1);
      expect(audio.playbackStarted, isTrue);
      expect(audio.microphoneStarted, isTrue);

      await cubit.setMicrophoneEnabled(false);
      expect(cubit.state.isMicrophoneEnabled, isFalse);
      expect(audio.microphoneStopped, isTrue);
    });

    test('手動ターン方式ではマイク停止後に発話を確定する', () async {
      final client = _ManualTurnRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      addTearDown(cubit.close);

      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      expect(cubit.requiresExplicitTurnEnd, isTrue);
      await cubit.setMicrophoneEnabled(false);

      expect(audio.microphoneStopped, isTrue);
      expect(client.finishedInputTurnCount, 1);
    });

    test('does not connect when microphone permission is denied', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(permissionGranted: false);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      addTearDown(cubit.close);

      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);

      expect(cubit.state.status, CallStatus.failure);
      expect(
        cubit.state.failure,
        RealtimeCallFailureKind.microphonePermissionDenied,
      );
      expect(client.connectCount, 0);
      expect(audio.openCount, 0);
    });

    for (final (label, gate) in <(String, ExternalAiSendGate)>[
      ('未同意・拒否・旧版のみ', _FakeExternalAiSendGate(allowed: false)),
      ('同意の判定で例外', _FakeExternalAiSendGate(allowed: true, throws: true)),
    ]) {
      test('外部AIの一括同意が$labelのとき、マイクも接続も開始しない', () async {
        final client = _FakeRealtimeCallClient();
        final audio = _FakeRealtimeCallAudio();
        final cubit = CallCubit(
          client,
          LoadProfileUseCase(_FakeProfileRepository()),
          audio,
          externalAiGate: gate,
        );
        addTearDown(cubit.close);

        await cubit.startCall();
        await Future<void>.delayed(Duration.zero);

        expect(cubit.state.status, CallStatus.failure);
        expect(
          cubit.state.failure,
          RealtimeCallFailureKind.externalAiConsentRequired,
        );
        expect(client.connectCount, 0);
        expect(audio.openCount, 0);
      });
    }

    test('外部AIの一括同意が現行版のとき、通話を接続する', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
        externalAiGate: _FakeExternalAiSendGate(allowed: true),
      );
      addTearDown(cubit.close);

      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);

      expect(client.connectCount, 1);
    });

    test('端末内通話で権限を拒否したとき、再試行できる', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(permissionGranted: false);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
        historyRepository: _RecordingCallHistory(),
        usesOnDeviceSpeech: true,
        consentRepository: _FakeCallConsentRepository()..accepted = true,
      );
      await cubit.startCall();
      expect(cubit.canRetry, isTrue);
      expect(client.closed, isFalse);
      expect(client.connectCount, 0);
      await cubit.close();
    });

    test('ミュートと解除の連打時、停止後に再開し古い録音を送らない', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(blockStopMicrophone: true);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      expect(audio.microphoneActive, isTrue);
      final mute = cubit.setMicrophoneEnabled(false);
      final unmute = cubit.setMicrophoneEnabled(true);
      audio.emitAudio();
      await Future<void>.delayed(Duration.zero);
      expect(client.sentAudioCount, 0);
      expect(cubit.state.isMicrophoneEnabled, isTrue);
      expect(audio.microphoneActive, isTrue);
      audio.stopMicrophoneComplete.complete();
      await Future.wait([mute, unmute]);
      expect(audio.microphoneActive, isTrue);
      audio.emitAudio();
      await Future<void>.delayed(Duration.zero);
      expect(client.sentAudioCount, 1);
      await cubit.close();
    });

    test('解除中に再度ミュートしたとき、最後の操作どおり録音を停止する', () async {
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        _FakeRealtimeCallClient(),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      await cubit.setMicrophoneEnabled(false);
      audio.blockNextStart = true;
      final unmute = cubit.setMicrophoneEnabled(true);
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.isMicrophoneEnabled, isFalse);
      expect(audio.microphoneActive, isFalse);
      final mute = cubit.setMicrophoneEnabled(false);
      audio.startMicrophoneComplete.complete();
      await Future.wait([unmute, mute]);
      expect(cubit.state.isMicrophoneEnabled, isFalse);
      expect(audio.microphoneActive, isFalse);
      await cubit.close();
    });

    test('録音停止待ちと解除後に届く旧認識結果は API に送らない', () async {
      final api = _SpeechTestApi();
      final input = _DelayedSpeechInput();
      final audio = _FakeRealtimeCallAudio(blockStopMicrophone: true);
      final cubit = CallCubit(
        OnDeviceCallClient(api, input, _SpeechTestOutput()),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
        historyRepository: _RecordingCallHistory(),
        usesOnDeviceSpeech: true,
        consentRepository: _FakeCallConsentRepository()..accepted = true,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      final duringStop = Completer<void>();
      final afterUnmute = Completer<void>();
      final firstRecognition = input.recognizeAfter(
        duringStop.future,
        '停止待ちの認識',
      );
      final secondRecognition = input.recognizeAfter(
        afterUnmute.future,
        '解除後の古い認識',
      );
      final mute = cubit.setMicrophoneEnabled(false);
      duringStop.complete();
      await firstRecognition;
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.isMicrophoneEnabled, isTrue);
      expect(api.generationCount, 0);
      audio.stopMicrophoneComplete.complete();
      await mute;
      expect(cubit.state.isMicrophoneEnabled, isFalse);
      await cubit.setMicrophoneEnabled(true);
      afterUnmute.complete();
      await secondRecognition;
      await Future<void>.delayed(Duration.zero);
      expect(api.generationCount, 0);
      input.emitRecognized('新しい認識', input.generation);
      await Future<void>.delayed(Duration.zero);
      expect(api.generationCount, 1);
      await cubit.close();
    });

    test('マイク停止に失敗した場合、停止未確認の状態を維持する', () async {
      final audio = _FakeRealtimeCallAudio(failStopMicrophone: true);
      final cubit = CallCubit(
        _FakeRealtimeCallClient(),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      await cubit.setMicrophoneEnabled(false);
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.status, CallStatus.failure);
      expect(cubit.state.isMicrophoneEnabled, isTrue);
      expect(audio.microphoneActive, isTrue);
      await cubit.close();
    });

    test('マイク開始に失敗した場合、有効と表示しない', () async {
      final audio = _FakeRealtimeCallAudio(failStartMicrophone: true);
      final cubit = CallCubit(
        _FakeRealtimeCallClient(),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.status, CallStatus.failure);
      expect(cubit.state.isMicrophoneEnabled, isFalse);
      expect(audio.microphoneActive, isFalse);
      await cubit.close();
    });

    test('停止後にエラーが発生した場合、実際の停止状態を表示する', () async {
      final audio = _FakeRealtimeCallAudio(failStopAfterChange: true);
      final cubit = CallCubit(
        _FakeRealtimeCallClient(),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      await cubit.setMicrophoneEnabled(false);
      expect(cubit.state.status, CallStatus.failure);
      expect(cubit.state.isMicrophoneEnabled, isFalse);
      expect(audio.microphoneActive, isFalse);
      await cubit.close();
    });

    test('開始後にエラーが発生した場合、停止完了まで録音状態を表示する', () async {
      final audio = _FakeRealtimeCallAudio(
        failStartAfterChange: true,
        blockStopMicrophone: true,
      );
      final cubit = CallCubit(
        _FakeRealtimeCallClient(),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.status, CallStatus.failure);
      expect(cubit.state.isMicrophoneEnabled, isTrue);
      expect(audio.microphoneActive, isTrue);
      audio.stopMicrophoneComplete.complete();
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.isMicrophoneEnabled, isFalse);
      await cubit.close();
    });

    test('録音停止待ちの間に進行中の生成を中断する', () async {
      final api = _SpeechTestApi();
      final input = _DelayedSpeechInput();
      final audio = _FakeRealtimeCallAudio(blockStopMicrophone: true);
      final cubit = CallCubit(
        OnDeviceCallClient(api, input, _SpeechTestOutput()),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
        historyRepository: _RecordingCallHistory(),
        usesOnDeviceSpeech: true,
        consentRepository: _FakeCallConsentRepository()..accepted = true,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      input.emitRecognized('発話', input.generation);
      await Future<void>.delayed(Duration.zero);
      expect(api.generationCount, 1);
      final mute = cubit.setMicrophoneEnabled(false);
      await Future<void>.delayed(Duration.zero);
      expect(audio.microphoneActive, isTrue);
      expect(api.cancellationCount, 1);
      audio.stopMicrophoneComplete.complete();
      await mute;
      await cubit.close();
    });

    test('録音開始待ちに dispose したとき、開始完了後に録音を停止する', () async {
      final audio = _FakeRealtimeCallAudio(blockStartMicrophone: true);
      final cubit = CallCubit(
        _FakeRealtimeCallClient(),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      expect(audio.microphoneStarted, isTrue);
      final closing = cubit.close();
      audio.startMicrophoneComplete.complete();
      await closing;
      expect(audio.microphoneActive, isFalse);
      expect(audio.microphoneStopped, isTrue);
    });

    test('権限確認中に終了したとき、遅れた拒否で終了状態を上書きしない', () async {
      final client = _FakeRealtimeCallClient();
      final permission = Completer<bool>();
      final audio = _FakeRealtimeCallAudio(permission: permission.future);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      final starting = cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      await cubit.endCall();
      permission.complete(false);
      await starting;
      expect(cubit.state.status, CallStatus.ended);
      expect(client.connectCount, 0);
      expect(audio.openCount, 0);
      await cubit.close();
    });

    test('安全性検査の失敗を受けたとき、録音と再生を停止する', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
        historyRepository: _RecordingCallHistory(),
        usesOnDeviceSpeech: true,
        consentRepository: _FakeCallConsentRepository()..accepted = true,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      client.emit(const RealtimeCallSafetyBlocked());
      client.emit(
        const RealtimeCallFailed(
          RealtimeCallFailureKind.safetyCheckUnavailable,
        ),
      );
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.status, CallStatus.failure);
      expect(cubit.state.safetyNotice, isTrue);
      expect(audio.microphoneStopped, isTrue);
      expect(audio.playbackStarted, isFalse);
      expect(cubit.canRetry, isFalse);
      await cubit.close();
    });

    test('通話の期限切れを受けたとき、録音と再生を停止する', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
        historyRepository: _RecordingCallHistory(),
        usesOnDeviceSpeech: true,
        consentRepository: _FakeCallConsentRepository()..accepted = true,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      client.emit(
        const RealtimeCallFailed(RealtimeCallFailureKind.sessionExpired),
      );
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.status, CallStatus.failure);
      expect(audio.microphoneActive, isFalse);
      expect(audio.playbackStarted, isFalse);
      expect(client.closed, isTrue);
      await cubit.close();
    });

    test('音声再生が完了するまで再生完了を通知しない', () async {
      final client = _PlaybackTrackingClient();
      final audio = _FakeRealtimeCallAudio(blockPlayback: true);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      client.emit(
        RealtimeCallAudioChunk(Uint8List.fromList([1, 0]), playbackId: 7),
      );
      await Future<void>.delayed(Duration.zero);
      expect(client.started, [7]);
      expect(client.finished, isEmpty);
      audio.playbackComplete.complete();
      await Future<void>.delayed(Duration.zero);
      expect(client.finished, [7]);
      await cubit.close();
    });

    test('撤回通知で再生中の音声と録音を停止する', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(blockPlayback: true);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      client.emit(RealtimeCallAudioChunk(Uint8List.fromList([1, 0])));
      await Future<void>.delayed(Duration.zero);
      expect(audio.played, [1]);

      client.emit(
        const RealtimeCallFailed(RealtimeCallFailureKind.notAuthorized),
      );
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.status, CallStatus.failure);
      expect(audio.microphoneActive, isFalse);
      expect(audio.playbackStarted, isFalse);
      expect(audio.playbackStopCount, greaterThan(0));
      audio.playbackComplete.complete();
      await cubit.close();
    });

    test('割り込み時に再生を停止し、キュー内の古い音声を破棄する', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(blockPlayback: true);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      client.emit(RealtimeCallAudioChunk(Uint8List.fromList([1, 0])));
      client.emit(RealtimeCallAudioChunk(Uint8List.fromList([2, 0])));
      await Future<void>.delayed(Duration.zero);
      client.emit(const RealtimeCallPlaybackInterrupted());
      await Future<void>.delayed(Duration.zero);
      audio.playbackComplete.complete();
      await Future<void>.delayed(Duration.zero);
      expect(audio.played, [1]);
      expect(audio.playbackStopCount, 1);
      await cubit.close();
    });

    test('開始処理中に終了したとき、遅れて接続されても通話を再開しない', () async {
      final client = _FakeRealtimeCallClient(blockConnect: true);
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      final starting = cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      await cubit.endCall();
      client.emit(const RealtimeCallConnected());
      client.emit(const RealtimeCallFailed(RealtimeCallFailureKind.connection));
      client.connectComplete.complete();
      await starting;
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.status, CallStatus.ended);
      expect(audio.microphoneStarted, isFalse);
      await cubit.close();
    });

    test('録音停止待ちの間も再生を停止する', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(blockStopMicrophone: true);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      final ending = cubit.endCall();
      await Future<void>.delayed(Duration.zero);
      expect(audio.playbackStarted, isFalse);
      audio.stopMicrophoneComplete.complete();
      expect(await ending, isTrue);
      await cubit.close();
    });

    test('録音停止に失敗したとき、通話終了を確認済みとしない', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(failStopMicrophone: true);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      expect(await cubit.endCall(), isFalse);
      expect(cubit.state.failure, RealtimeCallFailureKind.audioUnavailable);
      expect(client.closed, isTrue);
      await cubit.close();
    });

    test('割り込み後の再生開始を待つ間に終了したとき、再生を再停止する', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(blockRestart: true);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      client.emit(const RealtimeCallPlaybackInterrupted());
      await Future<void>.delayed(Duration.zero);
      await cubit.endCall();
      audio.restartComplete.complete();
      await Future<void>.delayed(Duration.zero);
      expect(audio.playbackStarted, isFalse);
      await cubit.close();
    });

    test('録音停止が失敗しても通話クライアントを終了する', () async {
      final client = _FakeRealtimeCallClient();
      final audio = _FakeRealtimeCallAudio(failStopMicrophone: true);
      final cubit = CallCubit(
        client,
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      await cubit.close();
      expect(client.closed, isTrue);
    });

    test('スピーカーと受話口を切り替え、失敗時は表示を戻して通話を続ける', () async {
      final audio = _FakeRealtimeCallAudio();
      final cubit = CallCubit(
        _FakeRealtimeCallClient(),
        LoadProfileUseCase(_FakeProfileRepository()),
        audio,
      );
      await cubit.startCall();
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.isSpeakerEnabled, isTrue);
      await cubit.setSpeakerEnabled(false);
      expect(cubit.state.isSpeakerEnabled, isFalse);
      expect(audio.speakerRoutes, [false]);
      audio.failSpeakerRoute = true;
      await cubit.setSpeakerEnabled(true);
      expect(cubit.state.isSpeakerEnabled, isFalse);
      expect(cubit.state.status, CallStatus.active);
      await cubit.close();
    });
  });
}

class _UnusedTextCallApi implements TextCallApi {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _DelayedSpeechInput implements SpeechInput {
  final _events = StreamController<SpeechInputEvent>.broadcast();
  int _generation = 0;

  @override
  int get generation => _generation;
  @override
  Stream<SpeechInputEvent> get events => _events.stream;
  void emitRecognized(String text, int generation) =>
      _events.add(SpeechRecognized(text, generation));
  Future<void> recognizeAfter(Future<void> pending, String text) async {
    final captured = generation;
    await pending;
    emitRecognized(text, captured);
  }

  @override
  Future<void> prepare(RealtimeCallRequest settings) async {}
  @override
  Future<void> acceptPcm16(Uint8List bytes) async {}
  @override
  Future<void> reset() async {
    _generation++;
  }

  @override
  Future<void> close() => _events.close();
}

class _SpeechTestOutput implements SpeechOutput {
  @override
  Future<void> prepare(RealtimeCallRequest settings) async {}
  @override
  Future<SynthesizedSpeech> synthesize(String text) =>
      throw StateError('テストでは使用しない');
  @override
  Future<void> close() async {}
}

class _SpeechTestApi implements TextCallApi {
  int generationCount = 0;
  int cancellationCount = 0;
  final _responses = StreamController<ChatGenerationEvent>.broadcast();
  @override
  Future<DateTime> start({
    required String callId,
    required String conversationId,
    required RealtimeCallRequest settings,
  }) async => DateTime.now().add(const Duration(minutes: 30));
  @override
  Stream<ChatGenerationEvent> generate({
    required String callId,
    required ChatGenerationRequest request,
  }) {
    generationCount++;
    return _responses.stream;
  }

  @override
  Future<void> cancel({
    required String callId,
    required String requestId,
  }) async {
    cancellationCount++;
  }

  @override
  Future<void> end(String callId) async {
    await _responses.close();
  }
}

class _FakeCallConsentRepository implements CallConsentRepository {
  bool accepted = false;
  bool failWrites = false;

  @override
  Future<Result<bool>> hasCurrentConsent() async => Success(accepted);

  @override
  Future<Result<void>> acceptCurrentNotice() async {
    if (failWrites) return const Failure(FailureKind.storage);
    accepted = true;
    return const Success(null);
  }
}

class _PendingCallFeedbackRepository implements FeedbackRepository {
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

class _PlaybackTrackingClient extends _FakeRealtimeCallClient
    implements CallPlaybackLifecycle {
  final started = <int>[];
  final finished = <int>[];

  @override
  void playbackStarted(int id) => started.add(id);

  @override
  void playbackFinished(int id) => finished.add(id);
}

class _FakeExternalAiSendGate implements ExternalAiSendGate {
  _FakeExternalAiSendGate({required this.allowed, this.throws = false});

  final bool allowed;
  final bool throws;

  @override
  Future<bool> allowsExternalSend() async {
    if (throws) throw StateError('consent read failed');
    return allowed;
  }
}

class _FakeRealtimeCallClient implements RealtimeCallClient {
  _FakeRealtimeCallClient({this.blockConnect = false});

  final bool blockConnect;
  final connectComplete = Completer<void>();
  final StreamController<RealtimeCallEvent> _controller =
      StreamController<RealtimeCallEvent>.broadcast();

  int connectCount = 0;
  int sentAudioCount = 0;
  bool closed = false;
  RealtimeCallRequest? request;
  void emit(RealtimeCallEvent event) => _controller.add(event);

  @override
  Stream<RealtimeCallEvent> get events => _controller.stream;

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    connectCount += 1;
    this.request = request;
    if (blockConnect) {
      await connectComplete.future;
    } else {
      _controller.add(const RealtimeCallConnected());
    }
  }

  @override
  Future<void> sendAudio(Uint8List bytes) async {
    sentAudioCount++;
  }

  @override
  Future<void> close() async {
    closed = true;
    if (blockConnect && !connectComplete.isCompleted) return;
    await _controller.close();
  }
}

class _DelayedConnectCallClient implements RealtimeCallClient {
  _DelayedConnectCallClient({
    this.blockFirstClose = false,
    this.failSecondClose = false,
  });

  final bool blockFirstClose;
  final bool failSecondClose;
  final connectComplete = Completer<void>();
  final firstCloseComplete = Completer<void>();
  final _events = StreamController<RealtimeCallEvent>.broadcast();
  int connectCount = 0;
  int closeCount = 0;
  bool upstreamConnected = false;

  @override
  Stream<RealtimeCallEvent> get events => _events.stream;

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    connectCount++;
    await connectComplete.future;
    upstreamConnected = true;
    _events.add(const RealtimeCallConnected());
  }

  @override
  Future<void> close() async {
    closeCount++;
    if (blockFirstClose && closeCount == 1) {
      await firstCloseComplete.future;
    }
    if (failSecondClose && closeCount == 2) {
      throw StateError('再停止失敗');
    }
    upstreamConnected = false;
  }

  @override
  Future<void> sendAudio(Uint8List bytes) async {}

  Future<void> dispose() => _events.close();
}

class _MemoryCallHistoryDeletionHoldStore
    implements CallHistoryDeletionHoldStore {
  bool blocked = false;
  bool failRead = false;

  @override
  Future<bool> isBlocked() async {
    if (failRead) throw Exception('read');
    return blocked;
  }

  @override
  Future<void> block() async => blocked = true;
}

class _RecordingChatSessionRepository implements ChatSessionRepository {
  bool removedAll = false;

  @override
  List<ChatConversation> getConversations() => const [];

  @override
  ChatConversation? findConversation(String id) => null;

  @override
  void saveConversation(ChatConversation conversation) {}

  @override
  bool deleteConversation(String id) => false;

  @override
  void deleteAllConversations() {}

  @override
  bool get storesHistoryOnServer => false;

  @override
  Future<void> refreshConversations() async {}

  @override
  Future<ChatConversation?> openConversation(String id) async => null;

  @override
  Future<bool> removeConversation(String id) async => false;

  @override
  Future<void> removeAllConversations() async => removedAll = true;

  @override
  Stream<List<ChatConversation>> watchConversations() => const Stream.empty();
}

class _ManualTurnRealtimeCallClient extends _FakeRealtimeCallClient
    implements RealtimeCallTurnControl {
  int finishedInputTurnCount = 0;

  @override
  Future<void> finishInputTurn() async {
    finishedInputTurnCount++;
  }
}

class _ExplicitMockCallClient extends _FakeRealtimeCallClient
    implements
        ManualCallMicrophoneLifecycle,
        CallMicrophoneLifecycle,
        RealtimeCallTurnControl {
  _ExplicitMockCallClient(this.audio);
  final _FakeRealtimeCallAudio audio;
  final actions = <String>[];

  @override
  void prepareInputTurn() => actions.add('prepare');

  @override
  Future<void> finishInputTurn() async {
    if (audio.microphoneActive) throw StateError('録音が停止していません');
    actions.add('commit');
  }

  @override
  Future<void> resetMicrophone() async => actions.add('clear');

  @override
  void resumeMicrophone() {}

  @override
  void setTurnGuard(int? Function() currentGeneration) {}
}

class _RecordingCallHistory implements CallHistoryRepository {
  final saved = <CallHistory>[];
  bool fail = false;

  @override
  Future<void> save(CallHistory history) async {
    if (fail) throw StateError('保存失敗');
    saved.add(history);
  }
}

class _FakeRealtimeCallAudio implements RealtimeCallAudio {
  _FakeRealtimeCallAudio({
    this.permissionGranted = true,
    this.permission,
    this.permanentlyDenied = false,
    this.settingsOpenResult = true,
    this.blockPlayback = false,
    this.blockRestart = false,
    this.blockStopMicrophone = false,
    this.blockStartMicrophone = false,
    this.failStartMicrophone = false,
    this.failStartAfterChange = false,
    this.failStopMicrophone = false,
    this.failStopAfterChange = false,
  });

  final bool permissionGranted;
  final Future<bool>? permission;
  final bool permanentlyDenied;
  final bool settingsOpenResult;
  int settingsOpenCount = 0;
  final bool blockPlayback;
  final bool blockRestart;
  final bool blockStopMicrophone;
  final bool blockStartMicrophone;
  final bool failStartMicrophone;
  final bool failStartAfterChange;
  final startMicrophoneComplete = Completer<void>();
  final stopMicrophoneComplete = Completer<void>();
  final bool failStopMicrophone;
  final bool failStopAfterChange;
  final restartComplete = Completer<void>();
  int playbackStartCount = 0;
  final playbackComplete = Completer<void>();
  final played = <int>[];
  int playbackStopCount = 0;
  final StreamController<Uint8List> _controller =
      StreamController<Uint8List>.broadcast();

  int openCount = 0;
  bool playbackStarted = false;
  bool microphoneStarted = false;
  bool microphoneActive = false;
  bool blockNextStart = false;
  bool microphoneStopped = false;

  @override
  Stream<Uint8List> get recordedAudio => _controller.stream;

  @override
  bool get isMicrophoneRecording => microphoneActive;

  @override
  Future<void> close() async {
    await _controller.close();
  }

  @override
  Future<void> open() async {
    openCount += 1;
  }

  @override
  Future<void> play(Uint8List bytes) async {
    played.add(bytes.first);
    if (blockPlayback) await playbackComplete.future;
  }

  int permissionRequestCount = 0;

  @override
  Future<MicrophonePermission> requestMicrophonePermission() async {
    permissionRequestCount++;
    if (permanentlyDenied) return MicrophonePermission.permanentlyDenied;
    final pending = permission;
    final granted = pending == null ? permissionGranted : await pending;
    return granted ? MicrophonePermission.granted : MicrophonePermission.denied;
  }

  @override
  Future<bool> openMicrophoneSettings() async {
    settingsOpenCount++;
    return settingsOpenResult;
  }

  void emitAudio() => _controller.add(Uint8List.fromList([1, 0]));

  final speakerRoutes = <bool>[];
  bool failSpeakerRoute = false;

  @override
  Future<void> setSpeakerEnabled(bool enabled) async {
    if (failSpeakerRoute) throw StateError('出力先の切り替え失敗');
    speakerRoutes.add(enabled);
  }

  @override
  Future<void> startMicrophone() async {
    microphoneStarted = true;
    if (blockStartMicrophone || blockNextStart) {
      blockNextStart = false;
      await startMicrophoneComplete.future;
    }
    if (failStartMicrophone) throw StateError('録音開始失敗');
    microphoneActive = true;
    if (failStartAfterChange) throw StateError('録音開始後に失敗');
  }

  @override
  Future<void> startPlayback() async {
    playbackStartCount++;
    if (blockRestart && playbackStartCount > 1) await restartComplete.future;
    playbackStarted = true;
  }

  @override
  Future<void> stopMicrophone() async {
    microphoneStopped = true;
    if (blockStopMicrophone) await stopMicrophoneComplete.future;
    if (failStopMicrophone) throw StateError('録音停止失敗');
    microphoneActive = false;
    if (failStopAfterChange) throw StateError('録音停止後に失敗');
  }

  @override
  Future<void> stopPlayback() async {
    playbackStopCount++;
    playbackStarted = false;
  }
}

class _FakeProfileRepository implements ProfileRepository {
  static const Profile _profile = (
    displayName: 'Alex',
    learningLanguage: LearningLanguage.en,
    conversationMode: ConversationMode.daily,
    occupation: null,
  );

  @override
  Future<Result<Profile?>> load() async => const Success(_profile);

  @override
  Future<Result<String?>> loadPhoto() async => const Success(null);

  @override
  Future<Result<void>> save(Profile profile) async => const Success(null);

  @override
  Future<Result<void>> saveWithPhoto(Profile profile, String? photo) async =>
      const Success(null);
}
