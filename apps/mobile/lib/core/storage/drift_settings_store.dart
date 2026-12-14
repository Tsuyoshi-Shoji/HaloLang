import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/storage/settings_store.dart';

/// アプリ DB の settings テーブルに保存する設定ストア。
class DriftSettingsStore implements SettingsStore {
  const DriftSettingsStore(this._database);

  final AppDatabase _database;

  @override
  Future<Result<String?>> read(String key) async {
    try {
      return Success(await _database.readSetting(key));
    } on Object {
      AppLogger.warning('settings_read_failed');
      return const Failure(FailureKind.storage);
    }
  }

  @override
  Future<Result<void>> write(String key, String value) async {
    try {
      await _database.writeSetting(key, value);
      return const Success(null);
    } on Object {
      AppLogger.warning('settings_write_failed');
      return const Failure(FailureKind.storage);
    }
  }

  @override
  Future<Result<void>> delete(String key) async {
    try {
      await _database.deleteSetting(key);
      return const Success(null);
    } on Object {
      AppLogger.warning('settings_delete_failed');
      return const Failure(FailureKind.storage);
    }
  }
}
