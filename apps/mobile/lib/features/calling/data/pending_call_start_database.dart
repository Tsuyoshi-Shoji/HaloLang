import 'dart:io';

import 'package:drift/drift.dart';
import 'package:drift/native.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/features/calling/data/legacy_pending_call_start_migration.dart';
import 'package:halolang/features/calling/data/secure_pending_call_start_store.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:sqlite3/sqlite3.dart';

const _pendingSchema =
    'CREATE TABLE pending_call_start ('
    'id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1), '
    'record TEXT CHECK (record IS NULL OR length(record) > 0))';

/// 通話開始の保留を、履歴削除で鍵を交換する会話DBから独立して保存する。
class PendingCallStartDatabase
    implements
        PendingCallStartMigrationDestination,
        MigratingPendingCallStartStore {
  PendingCallStartDatabase._(this._database);

  final _PendingDatabase _database;
  PendingCallStartStore? _legacy;
  PendingCallStartLock? _lock;

  static const keyName = 'halolang.pending_call_db_key.v1';

  /// 旧保留の有無を確認できない場合や、鍵とDBの片方だけが残る場合は
  /// 空のDBを作らない。再作成によって未精算の通話を見失うのを防ぐ。
  static Future<PendingCallStartDatabase> initialize({
    required File file,
    required FlutterSecureStorage storage,
    required PendingCallStartStore legacy,
    required PendingCallStartLock lock,
  }) => lock.runExclusive(() async {
    final previous = await legacy.read();
    if (previous == '') throw StateError('invalid legacy pending record');
    final database = await _openOrCreate(file, storage);
    try {
      if (previous != null) {
        final result = await LegacyPendingCallStartMigration(
          legacy: legacy,
          destination: database,
        ).copyWhileLocked();
        if (result != PendingCallStartMigrationResult.copied &&
            result != PendingCallStartMigrationResult.alreadyCopied) {
          throw StateError('pending migration unavailable');
        }
      }
      if (await legacy.read() != previous) {
        throw StateError('legacy pending record changed');
      }
      database._legacy = legacy;
      database._lock = lock;
      return database;
    } on Object {
      await database.close();
      rethrow;
    }
  });

  static Future<PendingCallStartDatabase> _openOrCreate(
    File file,
    FlutterSecureStorage storage,
  ) async {
    final saved = await storage.read(key: keyName);
    if (saved != null) return openExisting(file: file, keyHex: saved);
    for (final suffix in ['', '-journal', '-wal', '-shm']) {
      if (await FileSystemEntity.type(
            '${file.path}$suffix',
            followLinks: false,
          ) !=
          FileSystemEntityType.notFound) {
        throw StateError('pending database key missing');
      }
    }
    final key = ConversationDatabaseKeyStore(storage).generate();
    await storage.write(key: keyName, value: key);
    if (await storage.read(key: keyName) != key) {
      throw StateError('pending database key unavailable');
    }
    await file.create(exclusive: true);
    final db = sqlite3.open(file.path, mode: OpenMode.readWrite);
    try {
      configureEncryptedDatabase(db, key);
      db.execute('PRAGMA synchronous = FULL');
      db.execute('BEGIN IMMEDIATE');
      db.execute(_pendingSchema);
      db.execute(
        'INSERT INTO pending_call_start (id, record) VALUES (1, NULL)',
      );
      db.execute('COMMIT');
    } finally {
      db.close();
    }
    return openExisting(file: file, keyHex: key);
  }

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
    final previous = await _legacy?.read();
    if (previous != null && previous != record) {
      throw StateError('pending migration conflict');
    }
    return record as String?;
  }

  @override
  Future<void> write(String value) async {
    if (value.isEmpty) throw ArgumentError.value(value, 'value');
    if (await _legacy?.read() != null) {
      throw StateError('legacy pending record unresolved');
    }
    final changed = await _database.customUpdate(
      'UPDATE pending_call_start SET record = ? '
      'WHERE id = 1 AND record IS NULL',
      variables: [Variable.withString(value)],
    );
    if (changed != 1) throw StateError('pending database state changed');
  }

  @override
  Future<bool> clearAfterRecovery(
    String value,
    CallRecoveryStatus status,
    PendingCallStartLock lock,
  ) async {
    if ((_lock != null && !identical(lock, _lock)) ||
        (status != CallRecoveryStatus.stoppedAndSettled &&
            status != CallRecoveryStatus.neverStarted) ||
        await read() != value) {
      return false;
    }
    final legacy = _legacy;
    // 旧値の削除を確認できるまでは専用DBの比較削除に進まない。
    if (legacy != null && await legacy.read() != null) {
      if (legacy is! SecurePendingCallStartStore ||
          !await legacy.retireWhileLocked(value, status, lock)) {
        return false;
      }
    }
    return clearIfMatches(value);
  }

  @override
  Future<bool> clearIfMatches(String value) async {
    if (await _legacy?.read() != null) return false;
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
