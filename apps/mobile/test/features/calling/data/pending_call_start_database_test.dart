import 'dart:io';
import 'dart:isolate';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/features/calling/data/pending_call_start_database.dart';
import 'package:sqlite3/sqlite3.dart';

const _key = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const _otherKey =
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const _schema =
    'CREATE TABLE pending_call_start ('
    'id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1), '
    'record TEXT CHECK (record IS NULL OR length(record) > 0))';

File _fixture() {
  final directory = Directory.systemTemp.createTempSync('pending_call_');
  return File(
    '${directory.path}${Platform.pathSeparator}'
    '${DateTime.now().microsecondsSinceEpoch}_${Random.secure().nextInt(1 << 32)}.db',
  );
}

void _createFixture(File file) {
  final sqlite = sqlite3.open(file.path);
  try {
    configureEncryptedDatabase(sqlite, _key);
    sqlite.execute(_schema);
    sqlite.execute(
      'INSERT INTO pending_call_start (id, record) VALUES (1, NULL)',
    );
  } finally {
    sqlite.close();
  }
}

Future<void> _deleteFixture(File file) async {
  for (final suffix in ['', '-wal', '-shm', '-journal']) {
    final target = File('${file.path}$suffix');
    if (await target.exists()) await target.delete();
  }
  await file.parent.delete();
}

void main() {
  test('鍵が不正またはファイルが存在しない場合、自動作成せず失敗する', () async {
    final file = _fixture();
    addTearDown(() => _deleteFixture(file));
    await expectLater(
      PendingCallStartDatabase.openExisting(file: file, keyHex: ''),
      throwsStateError,
    );
    await expectLater(
      PendingCallStartDatabase.openExisting(file: file, keyHex: _key),
      throwsStateError,
    );
    expect(await file.exists(), isFalse);
    await file.writeAsBytes([1, 2, 3], flush: true);
    await expectLater(
      PendingCallStartDatabase.openExisting(file: file, keyHex: ''),
      throwsStateError,
    );
    expect(await file.readAsBytes(), [1, 2, 3]);
  });

  test('保存・再オープン後の比較削除は別の保留を削除しない', () async {
    final file = _fixture();
    addTearDown(() => _deleteFixture(file));
    _createFixture(file);
    final first = await PendingCallStartDatabase.openExisting(
      file: file,
      keyHex: _key,
    );
    try {
      expect(await first.read(), isNull);
      await first.write('first');
    } finally {
      await first.close();
    }

    final second = await PendingCallStartDatabase.openExisting(
      file: file,
      keyHex: _key,
    );
    try {
      expect(await second.read(), 'first');
      expect(await second.clearIfMatches('other'), isFalse);
      expect(await second.read(), 'first');
      expect(await second.clearIfMatches('first'), isTrue);
      await second.write('second');
      expect(await second.clearIfMatches('first'), isFalse);
      expect(await second.read(), 'second');
    } finally {
      await second.close();
    }
  });

  test('複数 isolate の同時書込では一つの保留だけが保存される', () async {
    final file = _fixture();
    addTearDown(() => _deleteFixture(file));
    _createFixture(file);
    final path = file.path;
    Future<bool> write(String value) => Isolate.run(() async {
      PendingCallStartDatabase? database;
      try {
        database = await PendingCallStartDatabase.openExisting(
          file: File(path),
          keyHex: _key,
        );
        await database.write(value);
        return true;
      } on StateError catch (error) {
        if (error.message == 'pending database state changed') return false;
        rethrow;
      } on SqliteException catch (error) {
        if (error.resultCode == 5 || error.resultCode == 6) return false;
        rethrow;
      } finally {
        await database?.close();
      }
    });

    final results = await Future.wait([write('first'), write('second')]);
    expect(results.where((result) => result), hasLength(1));
    final database = await PendingCallStartDatabase.openExisting(
      file: file,
      keyHex: _key,
    );
    try {
      expect(await database.read(), anyOf('first', 'second'));
    } finally {
      await database.close();
    }
  });

  test('異なる鍵では既存 DB を消さず、正しい鍵なら保留を再読込できる', () async {
    final file = _fixture();
    addTearDown(() => _deleteFixture(file));
    _createFixture(file);
    final first = await PendingCallStartDatabase.openExisting(
      file: file,
      keyHex: _key,
    );
    await first.write('pending');
    await first.close();
    await expectLater(
      PendingCallStartDatabase.openExisting(file: file, keyHex: _otherKey),
      throwsA(isA<Object>()),
    );
    final reopened = await PendingCallStartDatabase.openExisting(
      file: file,
      keyHex: _key,
    );
    try {
      expect(await reopened.read(), 'pending');
    } finally {
      await reopened.close();
    }
  });

  test('破損 DB を空として開かず、破棄もしない', () async {
    final file = _fixture();
    addTearDown(() => _deleteFixture(file));
    _createFixture(file);
    await file.writeAsBytes(List<int>.filled(128, 42), flush: true);
    await expectLater(
      PendingCallStartDatabase.openExisting(file: file, keyHex: _key),
      throwsA(isA<Object>()),
    );
    expect(await file.readAsBytes(), List<int>.filled(128, 42));
  });

  test('初期行のない DB は空の保留として扱わない', () async {
    final file = _fixture();
    addTearDown(() => _deleteFixture(file));
    _createFixture(file);
    final sqlite = sqlite3.open(file.path, mode: OpenMode.readWrite);
    try {
      configureEncryptedDatabase(sqlite, _key);
      sqlite.execute('DELETE FROM pending_call_start');
    } finally {
      sqlite.close();
    }
    await expectLater(
      PendingCallStartDatabase.openExisting(file: file, keyHex: _key),
      throwsStateError,
    );
    expect(await file.exists(), isTrue);
  });
}
