import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/core/storage/local_data_retention.dart';

class _Target implements ExpiringLocalData {
  final calls = <DateTime>[];

  @override
  Future<void> deleteExpired(DateTime now) async => calls.add(now);
}

class _FailingTarget implements ExpiringLocalData {
  @override
  Future<void> deleteExpired(DateTime now) async => throw StateError('failed');
}

void main() {
  test('自動削除は日付ごとに1回だけ実行し、失敗した対象があっても続ける', () async {
    var now = DateTime(2026, 6, 1, 8);
    final target = _Target();
    final retention = LocalDataRetention([
      _FailingTarget(),
      target,
    ], clock: () => now);

    await retention.runIfDue();
    now = DateTime(2026, 6, 1, 23, 59);
    await retention.runIfDue();
    now = DateTime(2026, 6, 2, 0, 1);
    await retention.runIfDue();

    expect(target.calls, [
      DateTime(2026, 6, 1, 8).toUtc(),
      DateTime(2026, 6, 2, 0, 1).toUtc(),
    ]);
  });

  test('cipher_version が空なら SQLCipher 無効として扱う', () {
    expect(() => verifyCipherVersion('4.6.1 community'), returnsNormally);
    for (final version in [null, '', ' ', 1]) {
      expect(
        () => verifyCipherVersion(version),
        throwsA(isA<SqlCipherUnavailableException>()),
      );
    }
  });
}
