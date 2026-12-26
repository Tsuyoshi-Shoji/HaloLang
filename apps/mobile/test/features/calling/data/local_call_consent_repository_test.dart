import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/features/calling/data/local_call_consent_repository.dart';

import '../../../support/startup_test_support.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('同意を保存すると再生成したリポジトリでも現行版を認識する', () async {
    final storage = TestSecureStorage();
    final store = SecureSettingsStore(storage);
    final repository = LocalCallConsentRepository(store);
    expect(
      (await repository.hasCurrentConsent() as Success<bool>).value,
      false,
    );
    expect(await repository.acceptCurrentNotice(), isA<Success<void>>());
    final restored = LocalCallConsentRepository(store);
    expect((await restored.hasCurrentConsent() as Success<bool>).value, true);
    storage.values['halolang.call_data_consent'] = '1';
    expect((await restored.hasCurrentConsent() as Success<bool>).value, false);
    expect(await restored.acceptCurrentNotice(), isA<Success<void>>());
    expect((await restored.hasCurrentConsent() as Success<bool>).value, true);
  });

  test('保存に失敗した場合、同意済みにならない', () async {
    final storage = TestSecureStorage()..failWrites = true;
    final repository = LocalCallConsentRepository(SecureSettingsStore(storage));
    await repository.hasCurrentConsent();
    expect(await repository.acceptCurrentNotice(), isA<Failure<void>>());
    expect(
      (await repository.hasCurrentConsent() as Success<bool>).value,
      false,
    );
  });

  test('異なる通話方式の同意は共有しない', () async {
    final store = SecureSettingsStore(TestSecureStorage());
    final onDevice = LocalCallConsentRepository(store);
    final validation = LocalCallConsentRepository(
      store,
      key: 'halolang.qwen_validation_call_consent',
      noticeVersion: '1',
    );
    expect(await onDevice.acceptCurrentNotice(), isA<Success<void>>());
    expect(
      (await validation.hasCurrentConsent() as Success<bool>).value,
      false,
    );
  });
}
