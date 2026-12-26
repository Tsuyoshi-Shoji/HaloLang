import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/features/setting/data/local_call_preferences_repository.dart';
import 'package:halolang/features/setting/domain/call_preferences_repository.dart';

import '../../../support/startup_test_support.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('未保存のとき、字幕と翻訳はオンで振り返りはオフになる', () async {
    final storage = TestSecureStorage();
    final repository = LocalCallPreferencesRepository(
      SecureSettingsStore(storage),
    );
    expect(
      (await repository.load() as Success<CallPreferences>).value,
      defaultCallPreferences,
    );
    expect(storage.writeCount, 0);
  });

  test('設定を保存したとき、再読込でき失敗時は既存値を保持する', () async {
    final storage = TestSecureStorage();
    final repository = LocalCallPreferencesRepository(
      SecureSettingsStore(storage),
    );
    const changed = (subtitles: false, translation: true, feedback: true);
    expect(await repository.save(changed), isA<Success<void>>());
    storage.failWrites = true;
    expect(await repository.save(defaultCallPreferences), isA<Failure<void>>());
    expect(
      (await repository.load() as Success<CallPreferences>).value,
      changed,
    );
  });

  test('保存値が不正なとき、初期値と誤認せずエラーになる', () async {
    final storage = TestSecureStorage()
      ..values[LocalCallPreferencesRepository.key] =
          '{"schemaVersion":1,"subtitles":true,"translation":false,"feedback":"true"}';
    final repository = LocalCallPreferencesRepository(
      SecureSettingsStore(storage),
    );
    expect(
      (await repository.load() as Failure<CallPreferences>).kind,
      FailureKind.corruptData,
    );
  });

  test('旧版の振り返り設定は新しいデータ取扱いへの同意とみなさない', () async {
    final storage = TestSecureStorage()
      ..values[LocalCallPreferencesRepository.key] =
          '{"schemaVersion":1,"subtitles":false,"translation":true,"feedback":true}';
    final repository = LocalCallPreferencesRepository(
      SecureSettingsStore(storage),
    );
    expect((await repository.load() as Success<CallPreferences>).value, (
      subtitles: false,
      translation: true,
      feedback: false,
    ));
  });

  test('旧版の告知に同意済みでも新しい告知への同意は必要になる', () async {
    final storage = TestSecureStorage()
      ..values[LocalCallPreferencesRepository.key] =
          '{"schemaVersion":1,"subtitles":false,"translation":true,"feedback":true,"feedbackNoticeVersion":1}';
    final repository = LocalCallPreferencesRepository(
      SecureSettingsStore(storage),
    );
    expect((await repository.load() as Success<CallPreferences>).value, (
      subtitles: false,
      translation: true,
      feedback: false,
    ));
  });
}
