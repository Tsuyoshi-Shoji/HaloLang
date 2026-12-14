import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/storage/settings_store.dart';

/// 旧 flutter_secure_storage の設定・プロフィールをアプリ DB へ1回だけ移す。
///
/// 移行先に値があればそちらを優先する。全件の書き込みと完了マーカーの保存に
/// 成功してから旧キーを削除する（途中で失敗したら次回起動時にやり直す）。
/// Cognito・アカウント削除などの廃止したキーは移行せずに削除する。
class LegacySettingsMigration {
  const LegacySettingsMigration({required this._legacy, required this._target});

  static const markerKey = 'halolang.migration.secure_settings.v1';

  static const migratedKeys = [
    'halolang.profile.v1',
    'halolang.call_preferences.v1',
    'halolang.tutorial_completed.v1',
    'halolang.legal_consent.v1',
    'chat_data_consent_server',
    'chat_data_consent_memory',
    'chat_scenario_notice',
    'halolang.call_data_consent',
  ];

  static const _discardedKeys = ['halolang.qwen_validation_call_consent'];
  static const _discardedPrefixes = [
    'cognito.refresh:',
    'deletion.receipt:',
    'halolang.call_data_consent.',
  ];

  final FlutterSecureStorage _legacy;
  final SettingsStore _target;

  /// 移行が完了済み、または今回完了したら true。
  Future<bool> run() async {
    switch (await _target.read(markerKey)) {
      case Success(value: 'done'):
        return true;
      case Failure():
        return false;
      case Success():
        break;
    }
    final Map<String, String> legacyValues;
    try {
      legacyValues = await _legacy.readAll();
    } on PlatformException {
      AppLogger.warning('settings_migration_read_failed');
      return false;
    } on MissingPluginException {
      return false;
    }
    for (final key in migratedKeys) {
      final value = legacyValues[key];
      if (value == null) continue;
      switch (await _target.read(key)) {
        case Success(value: null):
          if (await _target.write(key, value) is Failure) return false;
        case Success():
          break;
        case Failure():
          return false;
      }
    }
    if (await _target.write(markerKey, 'done') is Failure) return false;
    for (final key in legacyValues.keys) {
      if (!_shouldDelete(key)) continue;
      try {
        await _legacy.delete(key: key);
      } on PlatformException {
        AppLogger.warning('settings_migration_cleanup_failed');
      }
    }
    return true;
  }

  bool _shouldDelete(String key) =>
      migratedKeys.contains(key) ||
      _discardedKeys.contains(key) ||
      _discardedPrefixes.any(key.startsWith);
}
