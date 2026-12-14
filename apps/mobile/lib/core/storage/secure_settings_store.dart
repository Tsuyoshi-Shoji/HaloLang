import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/storage/settings_store.dart';

/// flutter_secure_storage に保存する設定ストア。
///
/// 段階1以降、設定の正はアプリ DB。ここは旧データの移行元とテスト用に残す。
class SecureSettingsStore implements SettingsStore {
  const SecureSettingsStore(this._storage);

  final FlutterSecureStorage _storage;

  @override
  Future<Result<String?>> read(String key) async {
    try {
      return Success(await _storage.read(key: key));
    } on PlatformException {
      AppLogger.warning('settings_read_failed');
      return const Failure(FailureKind.storage);
    } on MissingPluginException {
      AppLogger.warning('settings_storage_unavailable');
      return const Failure(FailureKind.storage);
    }
  }

  @override
  Future<Result<void>> write(String key, String value) async {
    try {
      await _storage.write(key: key, value: value);
      return const Success(null);
    } on PlatformException {
      AppLogger.warning('settings_write_failed');
      return const Failure(FailureKind.storage);
    } on MissingPluginException {
      AppLogger.warning('settings_storage_unavailable');
      return const Failure(FailureKind.storage);
    }
  }

  @override
  Future<Result<void>> delete(String key) async {
    try {
      await _storage.delete(key: key);
      return const Success(null);
    } on PlatformException {
      AppLogger.warning('settings_delete_failed');
      return const Failure(FailureKind.storage);
    } on MissingPluginException {
      AppLogger.warning('settings_storage_unavailable');
      return const Failure(FailureKind.storage);
    }
  }
}
