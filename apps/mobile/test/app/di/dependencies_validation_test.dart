import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/app/di/local_stores.dart';
import 'package:halolang/app/di/local_validation_call_entitlement.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/setting/data/unavailable_entitlement_repository.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';
import 'package:halolang/features/splash/application/resolve_startup_step_use_case.dart';
import 'package:halolang/features/splash/data/local_startup_repository.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:mocktail/mocktail.dart';

class _LearningDatabase extends Mock implements AppDatabase {}

class _DelayedConsentStore implements SettingsStore {
  _DelayedConsentStore({this.failDecline = false});

  final bool failDecline;
  final started = Completer<void>();
  final release = Completer<void>();
  String? value;

  @override
  Future<Result<String?>> read(String key) async => Success(value);

  @override
  Future<Result<void>> write(String key, String value) async {
    if (failDecline && value.startsWith('declined:')) {
      return const Failure(FailureKind.storage);
    }
    if (value == ExternalAiConsent.noticeVersion) {
      started.complete();
      await release.future;
    }
    this.value = value;
    return const Success(null);
  }

  @override
  Future<Result<void>> delete(String key) async {
    value = null;
    return const Success(null);
  }
}

class _FailingDeclineStore implements SettingsStore {
  String value = ExternalAiConsent.noticeVersion;
  bool failDecline = true;

  @override
  Future<Result<String?>> read(String key) async => Success(switch (key) {
    ExternalAiConsent.storageKey => value,
    LocalStartupRepository.tutorialKey => 'true',
    LocalStartupRepository.consentKey => currentLegalVersion,
    _ => null,
  });

  @override
  Future<Result<void>> write(String key, String value) async {
    if (failDecline && value.startsWith('declined:')) {
      return const Failure(FailureKind.storage);
    }
    this.value = value;
    return const Success(null);
  }

  @override
  Future<Result<void>> delete(String key) async => const Success(null);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const expectedValidationAccess = bool.fromEnvironment(
    'EXPECT_VALIDATION_ACCESS',
  );

  test('学習記録は設定DBではなく分離済みの専用DBからだけ読み込む', () async {
    final source = _LearningDatabase();
    final destination = _LearningDatabase();
    when(destination.loadLearningRecords).thenAnswer((_) async => []);
    final dependencies = createDependencies(
      localStores: LocalStores(
        settings: _DelayedConsentStore(),
        chatSessions: InMemoryChatSessionRepository(),
        appDatabase: source,
        learningDatabase: destination,
      ),
    );
    addTearDown(dependencies.reset);

    expect(
      await dependencies<OccupationLearningRepository>().fetchRecords(),
      isEmpty,
    );
    verify(destination.loadLearningRecords).called(1);
    verifyNever(source.loadLearningRecords);
  });

  test('学習DB分離に失敗したとき、設定DBがあっても学習記録を公開しない', () {
    final dependencies = createDependencies(
      localStores: LocalStores(
        settings: _DelayedConsentStore(),
        chatSessions: InMemoryChatSessionRepository(),
        appDatabase: _LearningDatabase(),
      ),
    );
    addTearDown(dependencies.reset);

    expect(dependencies.isRegistered<OccupationLearningRepository>(), isFalse);
  });

  test('別画面で同意の保存中に撤回したとき、遅れた同意で撤回を上書きしない', () async {
    final store = _DelayedConsentStore();
    final dependencies = createDependencies(
      localStores: LocalStores(
        settings: store,
        chatSessions: InMemoryChatSessionRepository(),
      ),
    );
    addTearDown(dependencies.reset);
    final accept = dependencies<ExternalAiConsentCubit>();
    final decline = dependencies<ExternalAiConsentCubit>();
    addTearDown(accept.close);
    addTearDown(decline.close);

    final accepting = accept.accept();
    await store.started.future;
    final declining = decline.decline();
    await Future<void>.delayed(Duration.zero);
    store.release.complete();
    await Future.wait([accepting, declining]);

    expect(accept.state.saveStatus, OperationStatus.failure);
    expect(decline.state.saveStatus, OperationStatus.success);
    expect(await ExternalAiConsent(store).allowsExternalSend(), isFalse);
    expect(store.value, 'declined:${ExternalAiConsent.noticeVersion}');
  });

  test('同意保存中の撤回が失敗したとき、どちらも成功とせず旧同意を表示しない', () async {
    final store = _DelayedConsentStore(failDecline: true);
    final dependencies = createDependencies(
      localStores: LocalStores(
        settings: store,
        chatSessions: InMemoryChatSessionRepository(),
      ),
    );
    addTearDown(dependencies.reset);
    final accept = dependencies<ExternalAiConsentCubit>();
    final decline = dependencies<ExternalAiConsentCubit>();
    final reload = dependencies<ExternalAiConsentCubit>();
    addTearDown(accept.close);
    addTearDown(decline.close);
    addTearDown(reload.close);

    final accepting = accept.accept();
    await store.started.future;
    final declining = decline.decline();
    store.release.complete();
    await Future.wait([accepting, declining]);
    await reload.loadStatus();

    expect(store.value, ExternalAiConsent.noticeVersion);
    expect(accept.state.saveStatus, OperationStatus.failure);
    expect(decline.state.saveStatus, OperationStatus.failure);
    expect(reload.state.statusLoadStatus, OperationStatus.failure);
    expect(reload.state.consentStatus, isNull);
  });

  test('撤回の保存失敗後は、別画面で旧同意を有効と表示せず再試行できる', () async {
    final store = _FailingDeclineStore();
    final dependencies = createDependencies(
      localStores: LocalStores(
        settings: store,
        chatSessions: InMemoryChatSessionRepository(),
      ),
    );
    addTearDown(dependencies.reset);
    final first = dependencies<ExternalAiConsentCubit>();
    final second = dependencies<ExternalAiConsentCubit>();
    addTearDown(first.close);
    addTearDown(second.close);

    await first.accept();
    await first.loadStatus();
    expect(first.state.consentStatus, ExternalAiConsentStatus.accepted);
    await first.decline();
    expect(first.state.saveStatus, OperationStatus.failure);
    await second.loadStatus();
    expect(second.state.statusLoadStatus, OperationStatus.failure);
    expect(second.state.consentStatus, isNull);

    store.failDecline = false;
    await first.decline();
    expect(first.state.saveStatus, OperationStatus.success);
    await second.loadStatus();
    expect(second.state.consentStatus, ExternalAiConsentStatus.declined);
  });

  test('撤回の保存失敗後に再起動相当で旧同意を使わず、明示的な再同意後だけ送信できる', () async {
    final store = _FailingDeclineStore();
    final stores = LocalStores(
      settings: store,
      chatSessions: InMemoryChatSessionRepository(),
    );
    final first = createDependencies(localStores: stores);
    addTearDown(first.reset);
    final firstGate = first<ExternalAiSendGate>();
    final firstConsent = first<ExternalAiConsentCubit>();
    final withdraw = first<ExternalAiConsentCubit>();
    addTearDown(firstConsent.close);
    addTearDown(withdraw.close);

    expect(await firstGate.allowsExternalSend(), isFalse);
    final firstStep = await first<ResolveStartupStepUseCase>()();
    expect(
      (firstStep as Success<StartupStep>).value,
      StartupStep.externalAiConsent,
    );
    await firstConsent.accept();
    expect(await firstGate.allowsExternalSend(), isTrue);
    await withdraw.decline();
    expect(withdraw.state.saveStatus, OperationStatus.failure);
    expect(store.value, ExternalAiConsent.noticeVersion);
    expect(await firstGate.allowsExternalSend(), isFalse);

    final restarted = createDependencies(localStores: stores);
    addTearDown(restarted.reset);
    final restartedGate = restarted<ExternalAiSendGate>();
    final restartedConsent = restarted<ExternalAiConsentCubit>();
    addTearDown(restartedConsent.close);
    expect(await restartedGate.allowsExternalSend(), isFalse);
    final restartedStep = await restarted<ResolveStartupStepUseCase>()();
    expect(
      (restartedStep as Success<StartupStep>).value,
      StartupStep.externalAiConsent,
    );
    await restartedConsent.accept();
    expect(await restartedGate.allowsExternalSend(), isTrue);

    store.failDecline = false;
    final finalDecline = restarted<ExternalAiConsentCubit>();
    addTearDown(finalDecline.close);
    await finalDecline.decline();
    expect(await restartedGate.allowsExternalSend(), isFalse);
    final afterDecline = createDependencies(localStores: stores);
    addTearDown(afterDecline.reset);
    final declined = afterDecline<ExternalAiConsentCubit>();
    addTearDown(declined.close);
    await declined.loadStatus();
    expect(declined.state.consentStatus, ExternalAiConsentStatus.declined);
    expect(
      await afterDecline<ExternalAiSendGate>().allowsExternalSend(),
      isFalse,
    );
    final declinedStep = await afterDecline<ResolveStartupStepUseCase>()();
    expect(
      (declinedStep as Success<StartupStep>).value,
      StartupStep.initialSettings,
    );

    store.value = ExternalAiConsent.noticeVersion;
    final restored = createDependencies(localStores: stores);
    addTearDown(restored.reset);
    expect(await restored<ExternalAiSendGate>().allowsExternalSend(), isFalse);
    final restoredStep = await restored<ResolveStartupStepUseCase>()();
    expect(
      (restoredStep as Success<StartupStep>).value,
      StartupStep.externalAiConsent,
    );
  });

  test('通常起動では検証用の利用権を使用しない', () async {
    final dependencies = createDependencies();
    addTearDown(dependencies.reset);

    expect(
      dependencies<EntitlementRepository>(),
      isA<UnavailableEntitlementRepository>(),
    );
  }, skip: expectedValidationAccess);

  test('検証用設定ではサーバー確認付きの利用権を使用する', () async {
    final dependencies = createDependencies();
    addTearDown(dependencies.reset);

    expect(
      dependencies<EntitlementRepository>(),
      isA<LocalValidationCallEntitlement>(),
    );
  }, skip: !expectedValidationAccess);
}
