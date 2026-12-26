import 'dart:io';

import 'package:flutter/services.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/storage/drift_settings_store.dart';
import 'package:halolang/core/storage/legacy_settings_migration.dart';
import 'package:halolang/core/storage/local_data_retention.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/chat/data/drift_chat_session_repository.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/occupation_learning/data/local_occupation_learning_repository.dart';
import 'package:path_provider/path_provider.dart';

/// 端末内の保存先一式。起動時に [openLocalStores] で開いて DI に渡す。
class LocalStores {
  const LocalStores({
    required this.settings,
    required this.chatSessions,
    this.appDatabase,
    this.conversationDatabase,
    this.expiringData = const [],
  });

  final SettingsStore settings;
  final ChatSessionRepository chatSessions;

  /// 開けなかった場合は null（学習記録は利用不可になる）。
  final AppDatabase? appDatabase;
  final ConversationDatabase? conversationDatabase;

  /// 保存期間を過ぎたら削除する対象。
  final List<ExpiringLocalData> expiringData;
}

/// アプリ DB と会話 DB を開き、旧設定の移行と会話の読み込みを行う。
///
/// 会話 DB を暗号化して開けない場合は平文で保存せず、会話をメモリだけで扱う。
Future<LocalStores> openLocalStores({
  DeviceChannel channel = const DeviceChannel(),
}) async {
  AppDatabase? appDatabase;
  SettingsStore settings;
  String? noBackupPath;
  try {
    noBackupPath = await channel.noBackupDirectory();
    if (noBackupPath == null) {
      AppLogger.warning('no_backup_directory_unavailable');
    }
  } on PlatformException {
    AppLogger.warning('no_backup_directory_unavailable');
  } on MissingPluginException {
    AppLogger.warning('no_backup_directory_unavailable');
  }
  try {
    final directory = await getApplicationSupportDirectory();
    final database = openAppDatabase(directory);
    // ここで実際に開き、失敗を検出する。
    await database.readSetting(LegacySettingsMigration.markerKey);
    appDatabase = database;
    settings = DriftSettingsStore(database);
    await LegacySettingsMigration(
      legacy: legacySettingsSecureStorage,
      target: settings,
    ).run();
  } on Object {
    AppLogger.warning('app_database_open_failed');
    settings = const SecureSettingsStore(legacySettingsSecureStorage);
  }

  ChatSessionRepository chatSessions;
  ConversationDatabase? conversationDatabase;
  final expiring = <ExpiringLocalData>[];
  try {
    final path = noBackupPath;
    if (path == null) throw StateError('no_backup_directory');
    const keys = ConversationDatabaseKeyStore(deviceLocalSecureStorage);
    final database = await openConversationDatabase(
      directory: Directory(path),
      keys: keys,
    );
    conversationDatabase = database;
    final repository = DriftChatSessionRepository(
      database,
      rotateKey: ConversationDatabaseKeyRotator(database, keys).rotate,
    );
    await repository.load();
    chatSessions = repository;
    expiring.add(repository);
  } on Object catch (error) {
    AppLogger.warning(
      error is SqlCipherUnavailableException
          ? 'conversation_database_cipher_unavailable'
          : 'conversation_database_open_failed',
    );
    chatSessions = InMemoryChatSessionRepository();
  }
  return LocalStores(
    settings: settings,
    chatSessions: chatSessions,
    appDatabase: appDatabase,
    conversationDatabase: conversationDatabase,
    expiringData: [
      ...expiring,
      if (appDatabase != null) LocalOccupationLearningRepository(appDatabase),
    ],
  );
}
