import 'package:halolang/features/calling/domain/call_start_permit.dart';

/// 書込先は値が空の場合のみ原子的に書き込み、競合時は既存値を保持する。
abstract interface class PendingCallStartMigrationDestination
    implements PendingCallStartStore {}

enum PendingCallStartMigrationResult {
  copied,
  alreadyCopied,
  conflict,
  unavailable,
}

/// 旧保留を保持したまま専用保存へ複製する。開始許可や移行完了を意味しない。
///
/// 排他は旧保存と専用保存の全利用者が共有する必要がある。実際の排他、
/// 初期化・鍵の安全性、および旧保留の削除はこの部品では提供しない。
class LegacyPendingCallStartMigration {
  const LegacyPendingCallStartMigration({
    required this.legacy,
    required this.destination,
    this.lock,
  });

  final PendingCallStartStore legacy;
  final PendingCallStartMigrationDestination destination;
  final PendingCallStartLock? lock;

  Future<PendingCallStartMigrationResult> copyPending() async {
    final lock = this.lock;
    if (lock == null) return PendingCallStartMigrationResult.unavailable;
    try {
      return await lock.runExclusive(copyWhileLocked);
    } on Object {
      return PendingCallStartMigrationResult.unavailable;
    }
  }

  /// DBの初期化から照合まで呼び出し側が同一の排他を保持している場合に使う。
  Future<PendingCallStartMigrationResult> copyWhileLocked() async {
    final oldRecord = await legacy.read();
    final current = await destination.read();
    if (oldRecord == null || oldRecord.isEmpty || current == '') {
      return PendingCallStartMigrationResult.unavailable;
    }
    if (current != null && current != oldRecord) {
      return PendingCallStartMigrationResult.conflict;
    }
    if (current == null) await destination.write(oldRecord);
    if (await legacy.read() != oldRecord ||
        await destination.read() != oldRecord) {
      return PendingCallStartMigrationResult.unavailable;
    }
    return current == null
        ? PendingCallStartMigrationResult.copied
        : PendingCallStartMigrationResult.alreadyCopied;
  }
}
