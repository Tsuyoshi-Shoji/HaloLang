import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/app/di/local_stores.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:integration_test/integration_test.dart';
import 'package:path_provider/path_provider.dart';

class _RestartTestStore implements SettingsStore {
  _RestartTestStore(this.file);

  final File file;
  bool failDecline = false;

  @override
  Future<Result<String?>> read(String key) async {
    if (key != ExternalAiConsent.storageKey) return const Success(null);
    final data = jsonDecode(await file.readAsString()) as Map<String, dynamic>;
    return Success(data['consent'] as String?);
  }

  @override
  Future<Result<void>> write(String key, String value) async {
    if (failDecline && value.startsWith('declined:')) {
      return const Failure(FailureKind.storage);
    }
    final data = jsonDecode(await file.readAsString()) as Map<String, dynamic>;
    data['consent'] = value;
    await file.writeAsString(jsonEncode(data), flush: true);
    return const Success(null);
  }

  @override
  Future<Result<void>> delete(String key) async {
    throw UnsupportedError('delete');
  }
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  const stage = String.fromEnvironment('CONSENT_RESTART_STAGE');
  const testId = String.fromEnvironment('CONSENT_RESTART_TEST_ID');

  Future<File> testFile() async {
    if (!RegExp(r'^[0-9a-f]{32}$').hasMatch(testId)) {
      throw StateError('CONSENT_RESTART_TEST_ID');
    }
    final directory = await getApplicationSupportDirectory();
    return File(
      '${directory.path}${Platform.pathSeparator}consent_restart_$testId.json',
    );
  }

  testWidgets('保存失敗後の旧同意を試験専用ファイルに残す', (tester) async {
    final file = await testFile();
    expect(await file.exists(), isFalse);
    await file.writeAsString(
      jsonEncode({'consent': ExternalAiConsent.noticeVersion, 'pid': pid}),
      flush: true,
    );
    try {
      final store = _RestartTestStore(file);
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

      expect(
        await dependencies<ExternalAiSendGate>().allowsExternalSend(),
        isFalse,
      );
      await accept.accept();
      expect(
        await dependencies<ExternalAiSendGate>().allowsExternalSend(),
        isTrue,
      );
      store.failDecline = true;
      await decline.decline();
      expect(decline.state.saveStatus, OperationStatus.failure);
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
    } on Object {
      if (await file.exists()) await file.delete();
      rethrow;
    }
  }, skip: stage != 'prepare');

  testWidgets('別プロセスで旧同意を拒否し再同意後だけ送信可能にする', (tester) async {
    final file = await testFile();
    expect(await file.exists(), isTrue);
    addTearDown(() async {
      if (await file.exists()) await file.delete();
    });
    final data = jsonDecode(await file.readAsString()) as Map<String, dynamic>;
    expect(data['pid'], isNot(pid));
    expect(data['consent'], ExternalAiConsent.noticeVersion);

    final store = _RestartTestStore(file);
    final dependencies = createDependencies(
      localStores: LocalStores(
        settings: store,
        chatSessions: InMemoryChatSessionRepository(),
      ),
    );
    addTearDown(dependencies.reset);
    final consent = dependencies<ExternalAiConsentCubit>();
    addTearDown(consent.close);

    expect(
      await dependencies<ExternalAiSendGate>().allowsExternalSend(),
      isFalse,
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
  }, skip: stage != 'verify');
}
