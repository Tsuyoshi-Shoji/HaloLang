import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/no_backup_settings_store.dart';

const _key = 'halolang.no_backup_test.v1';

void main() {
  late Directory directory;
  late NoBackupSettingsStore store;

  setUp(() async {
    directory = await Directory.systemTemp.createTemp('halolang_age_store_');
    store = NoBackupSettingsStore(directory, key: _key);
  });

  tearDown(() async {
    if (await directory.exists()) await directory.delete(recursive: true);
  });

  test('許可されたキーの値だけを読み書き・削除できる', () async {
    expect(
      await store.write(_key, '2026-12-21T00:00:00.000Z'),
      isA<Success<void>>(),
    );
    final stored = await store.read(_key);
    expect((stored as Success<String?>).value, '2026-12-21T00:00:00.000Z');
    expect(await store.read('other.key'), isA<Failure<String?>>());
    expect(await store.delete(_key), isA<Success<void>>());
    final deleted = await store.read(_key);
    expect((deleted as Success<String?>).value, isNull);
  });

  test('バックアップ除外ディレクトリを利用できない場合は保存を拒否する', () async {
    const unavailable = NoBackupSettingsStore(null, key: _key);
    expect(
      await unavailable.write(_key, '2026-12-21T00:00:00.000Z'),
      isA<Failure<void>>(),
    );
    expect(await unavailable.read(_key), isA<Failure<String?>>());
  });
}
