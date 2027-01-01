import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/features/calling/data/sqlite_pending_call_start_lock.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';

class SecurePendingCallStartStore implements PendingCallStartStore {
  const SecurePendingCallStartStore([this._storage = deviceLocalSecureStorage]);

  static const _key = 'halolang.calling.pending_start.v1';
  final FlutterSecureStorage _storage;

  @override
  Future<String?> read() => _storage.read(key: _key);

  @override
  Future<void> write(String value) => _storage.write(key: _key, value: value);

  @override
  Future<bool> clearIfMatches(String value) async => false;

  /// 旧版への書込を終了した配布構成だけで、専用DBに複製済みの旧値を退役させる。
  /// この処理が中断しても、専用DBには再照会に必要な同じ保留が残る。
  Future<bool> retireWhileLocked(
    String value,
    CallRecoveryStatus status,
    PendingCallStartLock lock,
  ) async {
    if (lock is! SqlitePendingCallStartLock ||
        !lock.heldByCurrentOperation ||
        (status != CallRecoveryStatus.stoppedAndSettled &&
            status != CallRecoveryStatus.neverStarted) ||
        await read() != value ||
        !lock.heldByCurrentOperation) {
      return false;
    }
    await _storage.delete(key: _key);
    return await read() == null;
  }
}
