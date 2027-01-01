import 'dart:io';
import 'dart:isolate';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/application/call_start_coordinator.dart';
import 'package:halolang/features/calling/data/pending_call_start_database.dart';
import 'package:halolang/features/calling/data/secure_pending_call_start_store.dart';
import 'package:halolang/features/calling/data/sqlite_pending_call_start_lock.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:mocktail/mocktail.dart';
import 'package:sqlite3/sqlite3.dart';

import '../../../support/startup_test_support.dart';

class _Gateway extends Mock implements CallStartPermitGateway {}

const _callId = '01234567-89ab-4cde-8123-456789abcdef';
const _record = '{"callId":"$_callId","permit":"expired","expiresAtMs":1}';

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
  group('旧保留の移行と停止・精算照合', () {
    late File file;
    late SqlitePendingCallStartLock lock;
    late TestSecureStorage storage;
    late SecurePendingCallStartStore legacy;
    late _Gateway gateway;
    late CallRecoveryStatus status;

    Future<PendingCallStartDatabase> open() =>
        PendingCallStartDatabase.initialize(
          file: file,
          storage: storage,
          legacy: legacy,
          lock: lock,
        );

    setUp(() async {
      file = _fixture();
      final lockFile = File('${file.path}.lock');
      lock = SqlitePendingCallStartLock(lockFile);
      addTearDown(() async {
        if (await lockFile.exists()) await lockFile.delete();
        await _deleteFixture(file);
      });
      storage = TestSecureStorage();
      legacy = SecurePendingCallStartStore(storage);
      await legacy.write(_record);
      when(() => storage.delete(key: any(named: 'key'))).thenAnswer((
        call,
      ) async {
        storage.values.remove(call.namedArguments[#key]);
      });
      gateway = _Gateway();
      status = CallRecoveryStatus.unknown;
      when(() => gateway.checkStatus(_callId)).thenAnswer((_) async => status);
      when(() => gateway.requestStop(_callId)).thenAnswer((_) async {});
    });

    for (final terminal in [
      CallRecoveryStatus.neverStarted,
      CallRecoveryStatus.stoppedAndSettled,
    ]) {
      test('複製と再起動を経て $terminal の照合後だけ両方の保留を解除する', () async {
        final first = await open();
        expect(await first.read(), _record);
        expect(await first.clearIfMatches(_record), isFalse);
        expect(
          await first.clearAfterRecovery(_record, terminal, lock),
          isFalse,
        );
        await first.close();
        final database = await open();
        addTearDown(database.close);
        final coordinator = CallStartCoordinator(gateway, database, lock: lock);
        for (final pending in [
          CallRecoveryStatus.inProgress,
          CallRecoveryStatus.stoppedSettlementPending,
          CallRecoveryStatus.settledStopUnconfirmed,
          CallRecoveryStatus.unknown,
        ]) {
          status = pending;
          expect(await coordinator.checkPending(), CallStartAttempt.pending);
          expect(await legacy.read(), _record);
          expect(await database.read(), _record);
          expect(
            await coordinator.start(
              const RealtimeCallRequest(
                learningLanguage: LearningLanguage.en,
                conversationMode: ConversationMode.daily,
                voiceType: CallVoiceType.male,
              ),
            ),
            CallStartAttempt.pending,
          );
        }
        verifyNever(gateway.issue);
        verify(() => gateway.requestStop(_callId)).called(1);
        status = terminal;
        expect(await coordinator.checkPending(), CallStartAttempt.recovered);
        expect(await legacy.read(), isNull);
        expect(await database.read(), isNull);
      });
    }

    test('旧値削除直後の応答喪失では専用保留を維持して再照会する', () async {
      when(() => storage.delete(key: any(named: 'key'))).thenAnswer((
        call,
      ) async {
        storage.values.remove(call.namedArguments[#key]);
        throw StateError('interrupted');
      });
      final first = await open();
      status = CallRecoveryStatus.stoppedAndSettled;
      final coordinator = CallStartCoordinator(gateway, first, lock: lock);
      expect(await coordinator.checkPending(), CallStartAttempt.pending);
      expect(await first.read(), _record);
      await first.close();
      final database = await open();
      addTearDown(database.close);
      final retry = CallStartCoordinator(gateway, database, lock: lock);
      expect(await retry.checkPending(), CallStartAttempt.recovered);
      verify(() => gateway.checkStatus(_callId)).called(2);
    });

    test('旧値と専用保留が異なるとき、上書きも解除もしない', () async {
      final database = await open();
      await database.close();
      await legacy.write('different');
      await expectLater(open(), throwsStateError);
      expect(await legacy.read(), 'different');
      await legacy.write(_record);
      final reopened = await open();
      addTearDown(reopened.close);
      expect(await reopened.read(), _record);
    });
  });

  for (final suffix in ['-wal', '-shm', '-journal']) {
    test('復元で $suffix だけが残ったとき、鍵と空DBを作成しない', () async {
      final file = _fixture();
      final lockFile = File('${file.path}.lock');
      addTearDown(() async {
        if (await lockFile.exists()) await lockFile.delete();
        await _deleteFixture(file);
      });
      final remaining = File('${file.path}$suffix');
      await remaining.writeAsString('test');
      final storage = TestSecureStorage();
      await expectLater(
        PendingCallStartDatabase.initialize(
          file: file,
          storage: storage,
          legacy: SecurePendingCallStartStore(storage),
          lock: SqlitePendingCallStartLock(lockFile),
        ),
        throwsStateError,
      );
      expect(storage.writeCount, 0);
      expect(await file.exists(), isFalse);
      expect(await remaining.readAsString(), 'test');
    });
  }

  test('初期化と再接続で保留を維持し、鍵喪失時には作り直さない', () async {
    final file = _fixture();
    final lockFile = File('${file.path}.lock');
    addTearDown(() async {
      if (await lockFile.exists()) await lockFile.delete();
      await _deleteFixture(file);
    });
    final storage = TestSecureStorage();
    final legacy = SecurePendingCallStartStore(storage);
    Future<PendingCallStartDatabase> open() =>
        PendingCallStartDatabase.initialize(
          file: file,
          storage: storage,
          legacy: legacy,
          lock: SqlitePendingCallStartLock(lockFile),
        );
    final first = await open();
    await first.write('pending');
    await first.close();
    final second = await open();
    expect(await second.read(), 'pending');
    await second.close();
    storage.values.remove(PendingCallStartDatabase.keyName);
    await expectLater(open(), throwsStateError);
    expect(storage.writeCount, 1);
    await legacy.write('legacy');
    await expectLater(open(), throwsStateError);
    expect(await legacy.read(), 'legacy');
  });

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
