import 'dart:io';

import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/storage/settings_store.dart';

/// Stores small, non-secret settings under the native OS-backup-excluded directory.
class NoBackupSettingsStore implements SettingsStore {
  const NoBackupSettingsStore(this._directory, {required this.key});

  final Directory? _directory;
  final String key;

  @override
  Future<Result<String?>> read(String key) async {
    final file = _fileFor(key);
    if (file == null) return const Failure(FailureKind.storage);
    try {
      if (!await file.exists()) return const Success(null);
      return Success(await file.readAsString());
    } on FormatException {
      AppLogger.warning('no_backup_settings_read_failed');
      return const Failure(FailureKind.corruptData);
    } on FileSystemException {
      AppLogger.warning('no_backup_settings_read_failed');
      return const Failure(FailureKind.storage);
    }
  }

  @override
  Future<Result<void>> write(String key, String value) async {
    final directory = _directory;
    final file = _fileFor(key);
    if (directory == null || file == null) {
      return const Failure(FailureKind.storage);
    }
    try {
      await directory.create(recursive: true);
      await file.writeAsString(value, flush: true);
      return const Success(null);
    } on FileSystemException {
      AppLogger.warning('no_backup_settings_write_failed');
      return const Failure(FailureKind.storage);
    }
  }

  @override
  Future<Result<void>> delete(String key) async {
    final file = _fileFor(key);
    if (file == null) return const Failure(FailureKind.storage);
    try {
      if (await file.exists()) await file.delete();
      return const Success(null);
    } on FileSystemException {
      AppLogger.warning('no_backup_settings_delete_failed');
      return const Failure(FailureKind.storage);
    }
  }

  File? _fileFor(String key) {
    final directory = _directory;
    if (directory == null ||
        key != this.key ||
        !RegExp(r'^[a-zA-Z0-9._-]+$').hasMatch(key)) {
      return null;
    }
    return File('${directory.path}${Platform.pathSeparator}$key');
  }
}
