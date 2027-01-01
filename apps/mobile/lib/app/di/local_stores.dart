import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/storage/conversation_storage_policy.dart';
import 'package:halolang/core/storage/daily_feedback_retention.dart';
import 'package:halolang/core/storage/drift_settings_store.dart';
import 'package:halolang/core/storage/legacy_settings_migration.dart';
import 'package:halolang/core/storage/learning_record_separation.dart';
import 'package:halolang/core/storage/local_data_retention.dart';
import 'package:halolang/core/storage/no_backup_directory.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/calling/data/pending_call_start_database.dart';
import 'package:halolang/features/calling/data/secure_pending_call_start_store.dart';
import 'package:halolang/features/calling/data/sqlite_pending_call_start_lock.dart';
import 'package:path/path.dart' as p;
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
    this.learningDatabase,
    this.conversationDatabase,
    this.pendingCalls,
    this.expiringData = const [],
  });

  final SettingsStore settings;
  final ChatSessionRepository chatSessions;

  /// 設定のバックアップ対象DB。
  final AppDatabase? appDatabase;

  /// 分離・版検証に成功した学習記録専用のバックアップ除外DB。
  final AppDatabase? learningDatabase;
  final ConversationDatabase? conversationDatabase;
  final ({PendingCallStartDatabase database, SqlitePendingCallStartLock lock})?
  pendingCalls;

  /// 保存期間を過ぎたら削除する対象。
  final List<ExpiringLocalData> expiringData;
}

/// アプリ DB と会話 DB を開き、旧設定の移行と会話の読み込みを行う。
///
/// 会話 DB を暗号化して開けない場合は平文で保存せず、会話をメモリだけで扱う。
Future<LocalStores> openLocalStores({
  DeviceChannel channel = const DeviceChannel(),
  bool enableClosedTestCalls = false,
}) async {
  AppDatabase? appDatabase;
  SettingsStore settings;
  final noBackupDirectory = await resolveNoBackupDirectory(channel: channel);
  final noBackupPath = noBackupDirectory?.path;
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

  AppDatabase? learningDatabase;
  final source = appDatabase;
  if (source != null && noBackupDirectory != null) {
    AppDatabase? candidate;
    try {
      final lock = SqlitePendingCallStartLock(
        File(p.join(noBackupDirectory.path, 'learning_records.lock')),
      );
      final opened = await lock.runExclusive(() async {
        final database = openLearningRecordDatabase(noBackupDirectory);
        candidate = database;
        await source.customStatement('PRAGMA secure_delete = ON');
        const isClosedTest = bool.fromEnvironment('CLOSED_TEST_BUILD');
        await LearningRecordSeparation(
          source: source,
          destination: database,
          newRecordOrigin: isClosedTest
              ? LearningRecordOrigin.closedTest
              : kReleaseMode
              ? LearningRecordOrigin.commercial
              : LearningRecordOrigin.development,
          scrubSource: () => scrubLegacyLearningRecords(source),
          scrubDestination: () => scrubLegacyLearningRecords(database),
        ).run();
        return database;
      });
      learningDatabase = opened;
    } on Object {
      AppLogger.warning('learning_record_database_unavailable');
      try {
        await candidate?.close();
      } on Object {
        AppLogger.warning('learning_record_database_close_failed');
      }
    }
  }

  ChatSessionRepository chatSessions;
  ConversationDatabase? conversationDatabase;
  ConversationDatabase? openingConversationDatabase;
  final expiring = <ExpiringLocalData>[];
  try {
    final directory = noBackupDirectory;
    if (directory == null) throw StateError('no_backup_directory');
    const keys = ConversationDatabaseKeyStore(deviceLocalSecureStorage);
    final lock = SqlitePendingCallStartLock(
      File(p.join(directory.path, 'conversations.policy.lock')),
    );
    final database = await lock.runExclusive(() async {
      const isClosedTest = bool.fromEnvironment('CLOSED_TEST_BUILD');
      final opened = await openConversationDatabase(
        directory: directory,
        keys: keys,
        preserveUnreadable: true,
      );
      openingConversationDatabase = opened;
      await ConversationStoragePolicy(
        opened,
        isClosedTest: isClosedTest,
        isRelease: kReleaseMode,
      ).run();
      await opened.resumeIndividualHistoryDeletions();
      return opened;
    });
    final repository = DriftChatSessionRepository(
      database,
      rotateKey: ConversationDatabaseKeyRotator(database, keys).rotate,
    );
    await repository.load();
    conversationDatabase = database;
    chatSessions = repository;
    expiring.add(repository);
    expiring.add(IndividualHistoryDeletionRetry(database));
    expiring.add(DailyFeedbackRetention(database));
  } on Object catch (error) {
    AppLogger.warning(
      error is SqlCipherUnavailableException
          ? 'conversation_database_cipher_unavailable'
          : 'conversation_database_open_failed',
    );
    try {
      await openingConversationDatabase?.close();
    } on Object {
      AppLogger.warning('conversation_database_close_failed');
    }
    chatSessions = InMemoryChatSessionRepository(
      persistentHistoryUnavailable: true,
    );
  }
  ({PendingCallStartDatabase database, SqlitePendingCallStartLock lock})?
  pending;
  if (enableClosedTestCalls &&
      noBackupPath != null &&
      noBackupPath.isNotEmpty &&
      conversationDatabase != null &&
      appDatabase != null) {
    try {
      final lock = SqlitePendingCallStartLock(
        File(p.join(noBackupPath, 'pending_calls.lock')),
      );
      final database = await PendingCallStartDatabase.initialize(
        file: File(p.join(noBackupPath, 'pending_calls.sqlite')),
        storage: deviceLocalSecureStorage,
        legacy: const SecurePendingCallStartStore(),
        lock: lock,
      );
      pending = (database: database, lock: lock);
    } on Object {
      AppLogger.warning('pending_call_database_unavailable');
    }
  }
  return LocalStores(
    pendingCalls: pending,
    settings: settings,
    chatSessions: chatSessions,
    appDatabase: appDatabase,
    learningDatabase: learningDatabase,
    conversationDatabase: conversationDatabase,
    expiringData: [
      ...expiring,
      if (learningDatabase != null)
        LocalOccupationLearningRepository(learningDatabase),
    ],
  );
}
