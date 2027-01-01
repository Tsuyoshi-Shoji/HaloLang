import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:mocktail/mocktail.dart';
import 'package:path/path.dart' as p;

class _Keys extends Mock implements ConversationDatabaseKeyStore {}

void main() {
  for (final suffix in ['', '-wal', '-shm', '-journal']) {
    test('鍵がなく既存のDB関連ファイル($suffix)があるとき、作り直さず利用を拒否する', () async {
      final directory = Directory(
        p.join(
          Directory.current.path,
          '.dart_tool',
          'storage_fixture_${pid}_${DateTime.now().microsecondsSinceEpoch}',
        ),
      );
      if (await directory.exists()) throw StateError('fixture_exists');
      await directory.create(recursive: true);
      addTearDown(() => directory.delete(recursive: true));
      final file = File(
        p.join(directory.path, '$conversationDatabaseFileName$suffix'),
      );
      await file.writeAsBytes([1, 2, 3], flush: true);
      final keys = _Keys();
      when(keys.read).thenAnswer((_) async => null);

      await expectLater(
        openConversationDatabase(directory: directory, keys: keys),
        throwsStateError,
      );

      expect(await file.readAsBytes(), [1, 2, 3]);
      verifyNever(keys.create);
      expect(
        await File(
          p.join(directory.path, conversationDatabaseFileName),
        ).exists(),
        suffix.isEmpty,
      );
    });
  }
}
