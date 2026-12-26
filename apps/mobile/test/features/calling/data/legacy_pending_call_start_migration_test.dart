import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/application/call_start_coordinator.dart';
import 'package:halolang/features/calling/data/legacy_pending_call_start_migration.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';

class _Store implements PendingCallStartMigrationDestination {
  _Store(this.record);

  String? record;
  bool failRead = false;
  bool failBeforeWrite = false;
  bool failAfterWrite = false;
  void Function()? afterRead;
  void Function()? afterWrite;
  int reads = 0;
  int writes = 0;
  int clears = 0;

  @override
  Future<String?> read() async {
    reads++;
    if (failRead) throw StateError('unavailable');
    final result = record;
    afterRead?.call();
    return result;
  }

  @override
  Future<void> write(String value) async {
    writes++;
    if (failBeforeWrite) throw StateError('unavailable');
    if (record != null) throw StateError('conflict');
    record = value;
    afterWrite?.call();
    if (failAfterWrite) throw StateError('unknown result');
  }

  @override
  Future<bool> clearIfMatches(String value) async {
    clears++;
    throw StateError('unexpected clear');
  }
}

class _FakeLock implements PendingCallStartLock {
  Future<void> _tail = Future<void>.value();

  @override
  Future<T> runExclusive<T>(Future<T> Function() operation) async {
    final previous = _tail;
    final completed = Completer<void>();
    _tail = completed.future;
    await previous;
    try {
      return await operation();
    } finally {
      completed.complete();
    }
  }
}

class _FailingLock implements PendingCallStartLock {
  @override
  Future<T> runExclusive<T>(Future<T> Function() operation) =>
      Future<T>.error(StateError('unavailable'));
}

class _Gateway implements CallStartPermitGateway {
  int issued = 0;

  @override
  Future<CallStartPermit> issue() async {
    issued++;
    throw StateError('unexpected issue');
  }

  @override
  Future<void> sendStart(CallStartPermit permit, RealtimeCallRequest request) =>
      throw StateError('unexpected start');

  @override
  Future<CallRecoveryStatus> checkStatus(String callId) =>
      throw StateError('unexpected lookup');

  @override
  Future<void> requestStop(String callId) =>
      throw StateError('unexpected stop');
}

void main() {
  const record = '{"callId":"old"}';
  late _Store legacy;
  late _Store destination;
  late _FakeLock lock;

  setUp(() {
    legacy = _Store(record);
    destination = _Store(null);
    lock = _FakeLock();
  });

  LegacyPendingCallStartMigration migration({PendingCallStartLock? withLock}) =>
      LegacyPendingCallStartMigration(
        legacy: legacy,
        destination: destination,
        lock: withLock,
      );

  test('旧保留を維持して複製し、再起動相当の再実行でも同じ保留を維持する', () async {
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.copied,
    );
    expect(legacy.record, record);
    expect(destination.record, record);
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.alreadyCopied,
    );
    expect(destination.writes, 1);
    expect(legacy.clears, 0);
    expect(destination.clears, 0);
  });

  test('保存前の障害は旧保留を維持し、再試行できる', () async {
    destination.failBeforeWrite = true;
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    expect(legacy.record, record);
    expect(destination.record, isNull);
    destination.failBeforeWrite = false;
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.copied,
    );
    expect(legacy.clears, 0);
  });

  test('保存後の応答喪失は旧保留を消さず、再実行で照合する', () async {
    destination.failAfterWrite = true;
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    expect(legacy.record, record);
    expect(destination.record, record);
    destination.failAfterWrite = false;
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.alreadyCopied,
    );
    expect(destination.writes, 1);
    expect(legacy.clears, 0);
  });

  test('保存後の照合が読取不能でも旧保留を消さず、復旧後に再照合する', () async {
    destination.afterWrite = () => destination.failRead = true;
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    expect(legacy.record, record);
    expect(destination.record, record);
    destination.failRead = false;
    destination.afterWrite = null;
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.alreadyCopied,
    );
    expect(legacy.clears, 0);
  });

  test('異なる保留があるときはどちらも上書き・削除しない', () async {
    destination.record = 'different';
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.conflict,
    );
    expect(legacy.record, record);
    expect(destination.record, 'different');
    expect(destination.writes, 0);
    expect(legacy.clears, 0);
    expect(destination.clears, 0);
  });

  test('読取後に別の保留が書かれた場合、条件付き書込の失敗を成功としない', () async {
    destination.afterRead = () {
      destination.afterRead = null;
      destination.record = 'concurrent';
    };
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    expect(legacy.record, record);
    expect(destination.record, 'concurrent');
    expect(legacy.clears, 0);
    expect(destination.clears, 0);
  });

  test('旧保留の不在は初期化済みや鍵正常の証拠とせず、専用側も変更しない', () async {
    for (final existing in [null, 'new-pending']) {
      legacy.record = null;
      destination.record = existing;
      expect(
        await migration(withLock: lock).copyPending(),
        PendingCallStartMigrationResult.unavailable,
      );
      expect(destination.record, existing);
    }
    expect(destination.writes, 0);
    expect(legacy.clears, 0);
  });

  test('旧記録が空文字、または専用保存が不正な場合は保留する', () async {
    legacy.record = '';
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    legacy.record = record;
    destination.record = '';
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    expect(destination.writes, 0);
    expect(legacy.clears, 0);
  });

  test('旧保存または専用保存が読めないとき、空と判断せず変更しない', () async {
    legacy.failRead = true;
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    legacy.failRead = false;
    destination.failRead = true;
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    expect(legacy.record, record);
    expect(destination.record, isNull);
    expect(destination.writes, 0);
    expect(legacy.clears, 0);
  });

  test('複製中に旧保留が変化したとき、成功とせず双方を保持する', () async {
    destination.afterWrite = () => legacy.record = 'changed';
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.unavailable,
    );
    expect(legacy.record, 'changed');
    expect(destination.record, record);
    expect(legacy.clears, 0);
    expect(destination.clears, 0);
  });

  test('排他が未設定または取得失敗のとき、どちらの保存にもアクセスしない', () async {
    for (final selected in [null, _FailingLock()]) {
      expect(
        await migration(withLock: selected).copyPending(),
        PendingCallStartMigrationResult.unavailable,
      );
    }
    expect(legacy.reads, 0);
    expect(destination.reads, 0);
    expect(destination.writes, 0);
  });

  test('同じ擬似排他下の並行コピーは1回のみ書き込み、旧保留も維持する', () async {
    final results = await Future.wait([
      migration(withLock: lock).copyPending(),
      migration(withLock: lock).copyPending(),
    ]);
    expect(results, [
      PendingCallStartMigrationResult.copied,
      PendingCallStartMigrationResult.alreadyCopied,
    ]);
    expect(destination.writes, 1);
    expect(legacy.record, record);
    expect(legacy.clears, 0);
  });

  test('コピー成功だけでは排他のない新規通話を許可しない', () async {
    expect(
      await migration(withLock: lock).copyPending(),
      PendingCallStartMigrationResult.copied,
    );
    final gateway = _Gateway();
    final coordinator = CallStartCoordinator(gateway, destination);
    const request = RealtimeCallRequest(
      learningLanguage: LearningLanguage.ja,
      conversationMode: ConversationMode.daily,
      voiceType: CallVoiceType.female,
    );
    expect(
      await coordinator.start(request),
      CallStartAttempt.storageUnavailable,
    );
    expect(gateway.issued, 0);
    expect(legacy.record, record);
  });
}
