import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/features/setting/data/local_profile_repository.dart';
import 'package:image/image.dart' as image;

import '../../../support/startup_test_support.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('保存に成功したとき、完了フラグと値を一度に保存し別インスタンスから読める', () async {
    final storage = TestSecureStorage();
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    const profile = (
      displayName: 'テスト',
      learningLanguage: LearningLanguage.ko,
      conversationMode: ConversationMode.business,
      occupation: null,
    );
    expect(await repository.save(profile), isA<Success<void>>());
    expect(storage.writeCount, 1);
    final Object? saved = jsonDecode(
      storage.values[LocalProfileRepository.profileKey] ?? '',
    );
    expect(saved, {
      'schemaVersion': 1,
      'setupCompleted': true,
      'displayName': 'テスト',
      'learningLanguage': 'ko',
      'conversationMode': 'business',
    });
    final reopened = LocalProfileRepository(SecureSettingsStore(storage));
    expect((await reopened.load() as Success<Profile?>).value, profile);
  });

  test('保存に失敗したとき、既存の値と完了状態を変更しない', () async {
    final storage = TestSecureStorage();
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    const profile = (
      displayName: '変更前',
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      occupation: null,
    );
    await repository.save(profile);
    storage.failWrites = true;
    expect(
      await repository.save((
        displayName: '変更後',
        learningLanguage: LearningLanguage.ja,
        conversationMode: ConversationMode.daily,
        occupation: null,
      )),
      isA<Failure<void>>(),
    );
    expect((await repository.load() as Success<Profile?>).value, profile);
  });

  test('画像とプロフィールを保存するとき、一度の書き込みで保存し再読込できる', () async {
    final storage = TestSecureStorage();
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    const profile = (
      displayName: '画像あり',
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      occupation: null,
    );
    final photo = base64Encode(
      image.encodeJpg(image.Image(width: 4, height: 4)),
    );
    expect(
      await repository.saveWithPhoto(profile, photo),
      isA<Success<void>>(),
    );
    expect(storage.writeCount, 1);
    expect((await repository.loadPhoto() as Success<String?>).value, photo);
    storage.failWrites = true;
    expect(await repository.saveWithPhoto(profile, null), isA<Failure<void>>());
    expect((await repository.loadPhoto() as Success<String?>).value, photo);
    storage.failWrites = false;
    expect(await repository.saveWithPhoto(profile, null), isA<Success<void>>());
    expect((await repository.loadPhoto() as Success<String?>).value, isNull);
  });

  test('復元した生年月日は削除し、以後も保存しない', () async {
    final storage = TestSecureStorage()
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily","occupation":"student","birthDate":"2000-02-29"}';
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    final profile = (
      displayName: '名前',
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      occupation: Occupation.student,
    );
    expect((await repository.load() as Success<Profile?>).value, profile);
    final saved = storage.values[LocalProfileRepository.profileKey] ?? '';
    expect(saved, isNot(contains('birthDate')));
    expect(saved, contains('"occupation":"student"'));

    expect(await repository.save(profile), isA<Success<void>>());
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains('birthDate')),
    );
  });

  test('旧形式のプロフィールは追加項目を未設定として読み込む', () async {
    final storage = TestSecureStorage()
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    final profile = (await repository.load() as Success<Profile?>).value;
    expect(profile?.occupation, isNull);
  });

  test('不正な旧生年月日もプロフィールを拒否せず、復元中に削除する', () async {
    final storage = TestSecureStorage()
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily","birthDate":"2023-02-29"}';
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    final profile = (await repository.load() as Success<Profile?>).value;
    expect(profile?.displayName, '名前');
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains('birthDate')),
    );
  });

  test('旧生年月日の削除に失敗したとき、プロフィールを読み込まず保存状態を保つ', () async {
    const raw =
        '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily","birthDate":"2000-02-29"}';
    final storage = TestSecureStorage()
      ..values[LocalProfileRepository.profileKey] = raw
      ..failWrites = true;
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    expect(
      (await repository.load() as Failure<Profile?>).kind,
      FailureKind.storage,
    );
    expect(storage.values[LocalProfileRepository.profileKey], raw);
  });

  test('新しい職業コードは保存後に読み戻せる', () async {
    final storage = TestSecureStorage();
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    for (final occupation in Occupation.selectable) {
      final profile = (
        displayName: '名前',
        learningLanguage: LearningLanguage.en,
        conversationMode: ConversationMode.daily,
        occupation: occupation,
      );
      expect(await repository.save(profile), isA<Success<void>>());
      final saved = jsonDecode(
        storage.values[LocalProfileRepository.profileKey] ?? '',
      );
      expect(saved['occupation'], occupation.code);
      expect((await repository.load() as Success<Profile?>).value, profile);
    }
  });

  test('フェーズ2の職業は提案書のコードで選択できる', () {
    const phaseTwo = {
      Occupation.manager: 'manager',
      Occupation.marketing: 'marketing',
      Occupation.customerSupport: 'customer_support',
      Occupation.designer: 'designer',
      Occupation.teacher: 'teacher',
      Occupation.logistics: 'logistics',
      Occupation.tourismGuide: 'tourism_guide',
      Occupation.researcher: 'researcher',
      Occupation.governmentPublicService: 'government_public_service',
    };
    for (final entry in phaseTwo.entries) {
      expect(Occupation.selectable, contains(entry.key));
      expect(entry.key.code, entry.value);
    }
  });

  test('旧職業コードは推測して別の職業に変換せず読み込む', () async {
    final storage = TestSecureStorage()
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily","occupation":"selfEmployed"}';
    final repository = LocalProfileRepository(SecureSettingsStore(storage));
    final profile = (await repository.load() as Success<Profile?>).value;
    expect(profile?.occupation, Occupation.selfEmployed);
  });

  for (final value in [
    '{',
    'null',
    '{"setupCompleted":true}',
    jsonEncode({
      'schemaVersion': 2,
      'setupCompleted': true,
      'displayName': 'テスト',
      'learningLanguage': 'en',
      'conversationMode': 'daily',
    }),
    for (final field in ['displayName', 'learningLanguage', 'conversationMode'])
      jsonEncode({
        'schemaVersion': 1,
        'setupCompleted': true,
        'displayName': 'テスト',
        'learningLanguage': 'en',
        'conversationMode': 'daily',
        field: '',
      }),
    for (final details in [
      {'occupation': 'unknown'},
    ])
      jsonEncode({
        'schemaVersion': 1,
        'setupCompleted': true,
        'displayName': 'テスト',
        'learningLanguage': 'en',
        'conversationMode': 'daily',
        ...details,
      }),
  ]) {
    test('保存データが不正($value)のとき、未設定と誤認せず破損として通知する', () async {
      final storage = TestSecureStorage()
        ..values[LocalProfileRepository.profileKey] = value;
      final repository = LocalProfileRepository(SecureSettingsStore(storage));
      expect(
        (await repository.load() as Failure<Profile?>).kind,
        FailureKind.corruptData,
      );
      expect(storage.values[LocalProfileRepository.profileKey], value);
    });
  }
}
