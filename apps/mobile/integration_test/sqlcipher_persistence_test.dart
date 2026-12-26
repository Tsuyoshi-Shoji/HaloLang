import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:integration_test/integration_test.dart';

// アプリの鍵には触れず、試験ごとに独立した保存先を使う。
class _TestKeys extends ConversationDatabaseKeyStore {
  _TestKeys(this.name) : super(_storage);

  static const _storage = FlutterSecureStorage();
  final String name;

  @override
  Future<String?> read() => _storage.read(key: name);

  @override
  Future<void> save(String keyHex) => _storage.write(key: name, value: keyHex);

  Future<void> clear() => _storage.delete(key: name);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  for (final lost in [true, false]) {
    test('会話DBは再接続後も読め、鍵の${lost ? "喪失" : "不一致"}時は空のDBになる', () async {
      final directory = await Directory.systemTemp.createTemp('cipher_test_');
      final name = 'test.${directory.uri.pathSegments.reversed.elementAt(1)}';
      final keys = _TestKeys(name);
      addTearDown(() => directory.delete(recursive: true));
      addTearDown(keys.clear);

      final first = await openConversationDatabase(
        directory: directory,
        keys: keys,
      );
      try {
        await first.saveDailyFeedback(
          '2026-12-25',
          'chat',
          '{}',
          DateTime.utc(2026, 12, 25),
        );
      } finally {
        await first.close();
      }
      final reopened = await openConversationDatabase(
        directory: directory,
        keys: _TestKeys(name),
      );
      try {
        expect(await reopened.loadDailyFeedbacks('2026-12'), hasLength(1));
      } finally {
        await reopened.close();
      }

      if (lost) {
        await keys.clear();
      } else {
        await keys.create();
      }
      final previous = await keys.read();
      final recovered = await openConversationDatabase(
        directory: directory,
        keys: keys,
      );
      try {
        expect(await recovered.loadDailyFeedbacks('2026-12'), isEmpty);
        final replacement = await keys.read();
        expect(replacement != null && replacement != previous, isTrue);
      } finally {
        await recovered.close();
      }
    });
  }
}
