import 'dart:io';

import 'package:drift/drift.dart';
import 'package:drift/native.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/features/calling/data/legacy_pending_call_start_migration.dart';
import 'package:sqlite3/sqlite3.dart';

const _pendingSchema =
    'CREATE TABLE pending_call_start ('
    'id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1), '
    'record TEXT CHECK (record IS NULL OR length(record) > 0))';

/// 初期化・移行・排他の接続前に使うことはできない専用 DB の部品。
///
/// 既存 DB 以外は開かず、鍵や DB の作成・削除・復旧を行わない。
class PendingCallStartDatabase implements PendingCallStartMigrationDestination {
  PendingCallStartDatabase._(this._database);

  final _PendingDatabase _database;

  static Future<PendingCallStartDatabase> openExisting({
    required File file,
    required String keyHex,
  }) async {
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(keyHex)) {
      throw StateError('pending database key unavailable');
    }
    if (!await file.exists()) {
      throw StateError('pending database unavailable');
    }

    final sqlite = sqlite3.open(file.path, mode: OpenMode.readWrite);
    _PendingDatabase? database;
    try {
      configureEncryptedDatabase(sqlite, keyHex);
      final integrity = sqlite.select('PRAGMA integrity_check');
      if (integrity.length != 1 || integrity.single.values.single != 'ok') {
        throw StateError('pending database integrity unavailable');
      }
      sqlite.execute('PRAGMA synchronous = FULL');
      final journal = sqlite.select('PRAGMA journal_mode').single.values.single;
      if (journal != 'delete' &&
          journal != 'truncate' &&
          journal != 'persist' &&
          journal != 'wal') {
        throw StateError('pending database journal unavailable');
      }
      final schema = sqlite.select(
        "SELECT type, sql FROM sqlite_master WHERE tbl_name = 'pending_call_start'",
      );
      if (schema.length != 1 ||
          schema.single['type'] != 'table' ||
          schema.single['sql'] != _pendingSchema) {
        throw StateError('pending database schema unavailable');
      }
      database = _PendingDatabase(
        NativeDatabase.opened(sqlite, enableMigrations: false),
      );
      final result = PendingCallStartDatabase._(database);
      await result.read();
      return result;
    } on Object {
      if (database == null) {
        sqlite.close();
      } else {
        await database.close();
      }
      rethrow;
    }
  }

  @override
  Future<String?> read() async {
    final rows = await _database
        .customSelect('SELECT id, record FROM pending_call_start')
        .get();
    if (rows.length != 1 || rows.single.read<int>('id') != 1) {
      throw StateError('pending database state unavailable');
    }
    final record = rows.single.data['record'];
    if (record != null && (record is! String || record.isEmpty)) {
      throw StateError('pending database state unavailable');
    }
    return record as String?;
  }

  @override
  Future<void> write(String value) async {
    if (value.isEmpty) throw ArgumentError.value(value, 'value');
    final changed = await _database.customUpdate(
      'UPDATE pending_call_start SET record = ? '
      'WHERE id = 1 AND record IS NULL',
      variables: [Variable.withString(value)],
    );
    if (changed != 1) throw StateError('pending database state changed');
  }

  @override
  Future<bool> clearIfMatches(String value) async {
    final changed = await _database.customUpdate(
      'UPDATE pending_call_start SET record = NULL '
      'WHERE id = 1 AND record = ?',
      variables: [Variable.withString(value)],
    );
    return changed == 1;
  }

  Future<void> close() => _database.close();
}

class _PendingDatabase extends GeneratedDatabase {
  _PendingDatabase(super.executor);

  @override
  int get schemaVersion => 1;

  @override
  Iterable<TableInfo<Table, Object?>> get allTables => const [];
}
