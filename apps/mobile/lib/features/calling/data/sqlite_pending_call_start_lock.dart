import 'dart:async';
import 'dart:io';

import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:sqlite3/sqlite3.dart';

/// 全 isolate・プロセスで同じアプリ専用のロックファイルを指定する。
/// 保留DBとは別の空のSQLiteファイルで排他し、許可や通話情報は書き込まない。
final class SqlitePendingCallStartLock implements PendingCallStartLock {
  SqlitePendingCallStartLock(this.file);

  final File file;
  Object? _owner;

  /// 別の操作や排他解除後の遅延処理から、旧保留の削除を実行させない。
  bool get heldByCurrentOperation =>
      _owner != null && identical(Zone.current[this], _owner);

  @override
  Future<T> runExclusive<T>(Future<T> Function() operation) async {
    final database = sqlite3.open(file.path);
    try {
      // 競合時はUIを待たせずに失敗し、保留の確認・変更を行わない。
      database.execute('PRAGMA busy_timeout = 0');
      database.execute('BEGIN IMMEDIATE');
      final owner = Object();
      _owner = owner;
      try {
        return await runZoned(operation, zoneValues: {this: owner});
      } finally {
        _owner = null;
        database.execute('ROLLBACK');
      }
    } finally {
      database.close();
    }
  }
}
