import 'dart:io';

import 'package:flutter/services.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:path/path.dart' as p;

/// OSがバックアップ除外を設定できた絶対パスだけを保存先として使う。
Future<Directory?> resolveNoBackupDirectory({
  DeviceChannel channel = const DeviceChannel(),
}) async {
  try {
    final path = await channel.noBackupDirectory();
    if (path != null && path.trim().isNotEmpty && p.isAbsolute(path)) {
      return Directory(path);
    }
  } on PlatformException {
    // 除外設定に失敗した場所へはフォールバックしない。
  } on MissingPluginException {
    // ネイティブ実装がない環境では永続化しない。
  }
  AppLogger.warning('no_backup_directory_unavailable');
  return null;
}
