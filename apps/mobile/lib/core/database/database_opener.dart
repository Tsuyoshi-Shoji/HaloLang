import 'dart:io';
import 'dart:math';

import 'package:drift/native.dart';
// DB を背景 isolate で開くと SQLite の例外が DriftRemoteException に包まれるため参照する。
// ignore: experimental_member_use
import 'package:drift/remote.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart';

const conversationDatabaseFileName = 'conversations.sqlite';
const appDatabaseFileName = 'app.sqlite';

/// SQLCipher が使えない（平文 SQLite が読み込まれた）ことを表す。
///
/// 平文へのフォールバックは禁止のため、この場合は会話 DB を開かない。
class SqlCipherUnavailableException implements Exception {
  const SqlCipherUnavailableException();

  @override
  String toString() => 'SqlCipherUnavailableException';
}

/// `PRAGMA cipher_version` の結果を検証する。空・null なら SQLCipher ではない。
void verifyCipherVersion(Object? version) {
  if (version is! String || version.trim().isEmpty) {
    throw const SqlCipherUnavailableException();
  }
}

/// 暗号化 DB の接続直後に実行する設定。`PRAGMA key` は最初に実行する必要がある。
///
/// バックグラウンド isolate で実行されるため、引数は送信可能な値だけにする。
void configureEncryptedDatabase(Database database, String keyHex) {
  if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(keyHex)) {
    throw ArgumentError('Invalid database key.');
  }
  database.execute("PRAGMA key = \"x'$keyHex'\";");
  final rows = database.select('PRAGMA cipher_version;');
  verifyCipherVersion(rows.isEmpty ? null : rows.first.values.first);
  // 削除したページを 0 で上書きし、削除済み会話がファイルに残らないようにする。
  database.execute('PRAGMA secure_delete = ON;');
  // 鍵が誤っていればここで SQLITE_NOTADB になる。
  database.select('SELECT count(*) FROM sqlite_master;');
}

/// 会話 DB の暗号鍵（32byte 乱数）を端末内 Keychain / Keystore に保存する。
///
/// iOS は first_unlock_this_device のため、バックアップ・機種変更で移行されない。
class ConversationDatabaseKeyStore {
  const ConversationDatabaseKeyStore(this._storage);

  static const storageKey = 'halolang.conversation_db_key.v1';

  final FlutterSecureStorage _storage;

  Future<String?> read() async {
    final value = await _storage.read(key: storageKey);
    return value != null && RegExp(r'^[0-9a-f]{64}$').hasMatch(value)
        ? value
        : null;
  }

  Future<String> create() async {
    final key = generate();
    await save(key);
    return key;
  }

  /// 保存せずに新しい鍵（32byte 乱数の16進文字列）を生成する。
  String generate() {
    final random = Random.secure();
    return List<int>.generate(
      32,
      (_) => random.nextInt(256),
    ).map((byte) => byte.toRadixString(16).padLeft(2, '0')).join();
  }

  Future<void> save(String keyHex) =>
      _storage.write(key: storageKey, value: keyHex);
}

/// 会話 DB の鍵を新しい乱数鍵に交換する（全履歴削除時に旧鍵を破棄するため）。
///
/// DB を新しい鍵で暗号化し直してから保存する。途中で失敗して鍵と DB が
/// 食い違った場合は、次回起動時に [openConversationDatabase] が作り直す。
class ConversationDatabaseKeyRotator {
  const ConversationDatabaseKeyRotator(this._database, this._keys);

  final ConversationDatabase _database;
  final ConversationDatabaseKeyStore _keys;

  Future<void> rotate() async {
    final key = _keys.generate();
    await _database.rekey(key);
    await _keys.save(key);
  }
}

/// 会話 DB を開く。[directory] は OS バックアップ対象外のディレクトリ。
///
/// 保存済みの鍵で復号できない（SQLITE_NOTADB）場合は、復元不能なため作り直す。
Future<ConversationDatabase> openConversationDatabase({
  required Directory directory,
  required ConversationDatabaseKeyStore keys,
}) async {
  final file = File(p.join(directory.path, conversationDatabaseFileName));
  var key = await keys.read();
  if (key == null) {
    // 鍵が失われた DB は復号できないため、ファイルごと破棄して作り直す。
    await deleteDatabaseFiles(file);
    key = await keys.create();
  }
  final database = _conversationDatabase(file, key);
  try {
    await database.customSelect('SELECT 1').get();
    return database;
  } on Object catch (error) {
    if (!isNotADatabaseError(error)) rethrow;
    await database.close();
    await deleteDatabaseFiles(file);
    return _conversationDatabase(file, await keys.create());
  }
}

ConversationDatabase _conversationDatabase(File file, String keyHex) =>
    ConversationDatabase(
      NativeDatabase.createInBackground(
        file,
        setup: (database) => configureEncryptedDatabase(database, keyHex),
      ),
    );

/// 鍵の不一致などで DB として読めないエラー（SQLITE_NOTADB = 26）か。
bool isNotADatabaseError(Object error) {
  final cause = error is DriftRemoteException ? error.remoteCause : error;
  return cause is SqliteException && cause.resultCode == 26;
}

/// アプリ DB を開く（段階1では平文。理由は `AppDatabase` を参照）。
AppDatabase openAppDatabase(Directory directory) => AppDatabase(
  NativeDatabase.createInBackground(
    File(p.join(directory.path, appDatabaseFileName)),
  ),
);

Future<void> deleteDatabaseFiles(File file) async {
  for (final suffix in const ['', '-wal', '-shm', '-journal']) {
    final target = File('${file.path}$suffix');
    if (await target.exists()) await target.delete();
  }
}
