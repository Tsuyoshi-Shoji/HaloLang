import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/app/di/local_stores.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/storage/drift_settings_store.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/splash/application/resolve_startup_step_use_case.dart';
import 'package:halolang/features/splash/data/local_startup_repository.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:integration_test/integration_test.dart';
import 'package:path_provider/path_provider.dart';

class _FaultInjectedStore implements SettingsStore {
  _FaultInjectedStore(this.delegate);

  final SettingsStore delegate;
  bool failDecline = false;

  @override
  Future<Result<String?>> read(String key) => delegate.read(key);

  @override
  Future<Result<void>> write(String key, String value) {
    if (failDecline &&
        key == ExternalAiConsent.storageKey &&
        value.startsWith('declined:')) {
      return Future.value(const Failure(FailureKind.storage));
    }
    return delegate.write(key, value);
  }

  @override
  Future<Result<void>> delete(String key) => delegate.delete(key);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  const stage = String.fromEnvironment('CONSENT_RESTART_STAGE');
  const testId = String.fromEnvironment('CONSENT_RESTART_TEST_ID');
  const pidKey = 'test.consent_restart.pid';

  Future<Directory> testDirectory() async {
    if (!RegExp(r'^[0-9a-f]{32}$').hasMatch(testId)) {
      throw StateError('CONSENT_RESTART_TEST_ID');
    }
    final root = await getApplicationSupportDirectory();
    return Directory(
      '${root.path}${Platform.pathSeparator}consent_restart_db_$testId',
    );
  }

  test('設定DBへの撤回保存失敗後、旧同意を残して停止する', () async {
    final directory = await testDirectory();
    expect(await directory.exists(), isFalse);
    await directory.create();
    var succeeded = false;
    final database = openAppDatabase(directory);
    try {
      final store = _FaultInjectedStore(DriftSettingsStore(database));
      expect(await store.write(pidKey, '$pid'), isA<Success<void>>());
      expect(
        await store.write(LocalStartupRepository.tutorialKey, 'true'),
        isA<Success<void>>(),
      );
      expect(
        await store.write(
          LocalStartupRepository.consentKey,
          currentLegalVersion,
        ),
        isA<Success<void>>(),
      );
      expect(
        await store.write(
          ExternalAiConsent.storageKey,
          ExternalAiConsent.noticeVersion,
        ),
        isA<Success<void>>(),
      );
      final dependencies = createDependencies(
        localStores: LocalStores(
          settings: store,
          chatSessions: InMemoryChatSessionRepository(),
        ),
      );
      final consent = dependencies<ExternalAiConsentCubit>();
      try {
        expect(
          await dependencies<ExternalAiSendGate>().allowsExternalSend(),
          isFalse,
        );
        await consent.accept();
        expect(consent.state.saveStatus, OperationStatus.success);
        expect(
          await dependencies<ExternalAiSendGate>().allowsExternalSend(),
          isTrue,
        );
        store.failDecline = true;
        final withdrawal = dependencies<ExternalAiConsentCubit>();
        try {
          await withdrawal.decline();
          expect(withdrawal.state.saveStatus, OperationStatus.failure);
          expect(
            await dependencies<ExternalAiSendGate>().allowsExternalSend(),
            isFalse,
          );
          expect(
            await store.read(ExternalAiConsent.storageKey),
            isA<Success<String?>>().having(
              (result) => result.value,
              'value',
              ExternalAiConsent.noticeVersion,
            ),
          );
        } finally {
          await withdrawal.close();
        }
      } finally {
        await consent.close();
        await dependencies.reset();
      }
      succeeded = true;
    } finally {
      await database.close();
      if (!succeeded && await directory.exists()) {
        await directory.delete(recursive: true);
      }
    }
  }, skip: stage != 'prepare');

  test('別プロセスで設定DBの旧同意を拒否し、再同意後だけ送信できる', () async {
    final directory = await testDirectory();
    expect(await directory.exists(), isTrue);
    final database = openAppDatabase(directory);
    try {
      final store = DriftSettingsStore(database);
      final previousPid = await store.read(pidKey);
      expect(
        previousPid,
        isA<Success<String?>>().having(
          (result) => result.value,
          'pid',
          allOf(matches(RegExp(r'^[1-9][0-9]*$')), isNot('$pid')),
        ),
      );
      expect(
        await store.read(ExternalAiConsent.storageKey),
        isA<Success<String?>>().having(
          (result) => result.value,
          'value',
          ExternalAiConsent.noticeVersion,
        ),
      );
      final dependencies = createDependencies(
        localStores: LocalStores(
          settings: store,
          chatSessions: InMemoryChatSessionRepository(),
        ),
      );
      final consent = dependencies<ExternalAiConsentCubit>();
      try {
        expect(
          await dependencies<ExternalAiSendGate>().allowsExternalSend(),
          isFalse,
        );
        expect(
          await dependencies<ResolveStartupStepUseCase>()(),
          isA<Success<StartupStep>>().having(
            (result) => result.value,
            'step',
            StartupStep.externalAiConsent,
          ),
        );
        await consent.loadStatus();
        expect(
          consent.state.consentStatus,
          ExternalAiConsentStatus.reconsentRequired,
        );
        await consent.accept();
        expect(consent.state.saveStatus, OperationStatus.success);
        expect(
          await dependencies<ExternalAiSendGate>().allowsExternalSend(),
          isTrue,
        );
        expect(
          await dependencies<ResolveStartupStepUseCase>()(),
          isA<Success<StartupStep>>().having(
            (result) => result.value,
            'step',
            StartupStep.initialSettings,
          ),
        );
        final declined = dependencies<ExternalAiConsentCubit>();
        try {
          await declined.decline();
          expect(declined.state.saveStatus, OperationStatus.success);
          expect(
            await dependencies<ExternalAiSendGate>().allowsExternalSend(),
            isFalse,
          );
          expect(
            await dependencies<ResolveStartupStepUseCase>()(),
            isA<Success<StartupStep>>().having(
              (result) => result.value,
              'step',
              StartupStep.initialSettings,
            ),
          );
        } finally {
          await declined.close();
        }
      } finally {
        await consent.close();
        await dependencies.reset();
      }
    } finally {
      await database.close();
      if (await directory.exists()) await directory.delete(recursive: true);
    }
  }, skip: stage != 'verify');
}
