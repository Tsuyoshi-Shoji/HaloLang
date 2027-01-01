import 'dart:io';
import 'dart:isolate';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/data/sqlite_pending_call_start_lock.dart';
import 'package:sqlite3/sqlite3.dart';

Future<bool> _acquire(String path) async {
  try {
    return await SqlitePendingCallStartLock(
      File(path),
    ).runExclusive(() async => true);
  } on SqliteException catch (error) {
    if (error.resultCode != 5) rethrow; // SQLITE_BUSY
    return false;
  }
}

void main() {
  late File file;
  setUp(() async {
    final directory = await Directory.systemTemp.createTemp('call_lock_');
    file = File('${directory.path}${Platform.pathSeparator}lock.db');
    addTearDown(() async {
      if (await file.exists()) await file.delete();
      await directory.delete();
    });
  });

  test('別接続・別isolateから同時に保留操作できず、完了後は再取得できる', () async {
    final path = file.path;
    final lock = SqlitePendingCallStartLock(file);
    await lock.runExclusive(() async {
      expect(await _acquire(path), isFalse);
      expect(await Isolate.run(() => _acquire(path)), isFalse);
    });
    expect(await Isolate.run(() => _acquire(path)), isTrue);
  });

  test('保留操作が失敗したときも次の回復処理がロックを取得できる', () async {
    final lock = SqlitePendingCallStartLock(file);
    await expectLater(
      lock.runExclusive<void>(() async => throw StateError('模擬失敗')),
      throwsStateError,
    );
    expect(await _acquire(file.path), isTrue);
  });
}
