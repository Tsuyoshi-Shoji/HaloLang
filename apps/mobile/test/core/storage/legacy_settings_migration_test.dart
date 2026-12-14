import 'package:drift/drift.dart' show driftRuntimeOptions;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/storage/drift_settings_store.dart';
import 'package:halolang/core/storage/legacy_settings_migration.dart';
import 'package:mocktail/mocktail.dart';

import '../../support/startup_test_support.dart';

void main() {
  driftRuntimeOptions.dontWarnAboutMultipleDatabases = true;
  late AppDatabase database;
  late DriftSettingsStore target;
  late TestSecureStorage legacy;

  setUp(() {
    database = AppDatabase(NativeDatabase.memory());
    target = DriftSettingsStore(database);
    legacy = TestSecureStorage();
    when(() => legacy.readAll()).thenAnswer((_) async => {...legacy.values});
    when(() => legacy.delete(key: any(named: 'key'))).thenAnswer((
      invocation,
    ) async {
      legacy.values.remove(invocation.namedArguments[#key]);
    });
  });

  tearDown(() => database.close());

  LegacySettingsMigration migration() =>
      LegacySettingsMigration(legacy: legacy, target: target);

  test('旧設定をアプリ DB へ移し、移行済みキーと廃止キーを secure storage から削除する', () async {
    legacy.values.addAll({
      'halolang.profile.v1': '{"name":"old"}',
      'halolang.tutorial_completed.v1': 'true',
      'halolang.qwen_validation_call_consent': 'true',
      'cognito.refresh:user': 'secret',
      'deletion.receipt:abc': 'receipt',
      'halolang.call_data_consent.user': 'true',
      'conversation_database_key': 'kept',
    });
    await target.write('halolang.tutorial_completed.v1', 'false');

    expect(await migration().run(), isTrue);

    expect(await database.readSetting('halolang.profile.v1'), '{"name":"old"}');
    // 移行先に既にある値は上書きしない。
    expect(
      await database.readSetting('halolang.tutorial_completed.v1'),
      'false',
    );
    expect(
      await database.readSetting(LegacySettingsMigration.markerKey),
      'done',
    );
    expect(legacy.values, {'conversation_database_key': 'kept'});
  });

  test('移行済みなら secure storage を読まない', () async {
    await target.write(LegacySettingsMigration.markerKey, 'done');
    legacy.values['halolang.profile.v1'] = '{"name":"old"}';

    expect(await migration().run(), isTrue);

    verifyNever(() => legacy.readAll());
    expect(await database.readSetting('halolang.profile.v1'), isNull);
  });
}
