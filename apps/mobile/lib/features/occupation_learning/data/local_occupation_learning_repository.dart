import 'dart:convert';

import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/storage/local_data_retention.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:unorm_dart/unorm_dart.dart' as unorm;

/// 学習記録は端末内のアプリ DB、場面カタログはサーバー（[OccupationSceneSource]）から取る。
class LocalOccupationLearningRepository
    implements OccupationLearningRepository, ExpiringLocalData {
  const LocalOccupationLearningRepository(
    this._database, {
    this.scenes,
    this.clock,
  });

  final AppDatabase _database;
  final OccupationSceneSource? scenes;
  final DateTime Function()? clock;

  @override
  Future<OccupationSceneCatalog> fetchScenes(Occupation occupation) {
    final source = scenes;
    if (source == null) {
      return Future.error(OccupationLearningFailure.unavailable);
    }
    return source.fetchScenes(occupation);
  }

  @override
  Future<List<LearningRecord>> fetchRecords() async {
    final List<LearningRecordRow> rows;
    try {
      rows = await _database.loadLearningRecords();
    } on Object {
      AppLogger.warning('learning_records_load_failed');
      throw OccupationLearningFailure.unavailable;
    }
    final now = (clock?.call() ?? DateTime.now()).toUtc();
    final records = [
      for (final row in rows)
        if (row.lastUsedAt > 0 &&
            row.lastUsedAt <= now.millisecondsSinceEpoch &&
            row.lastUsedAt >
                now.subtract(learningRecordRetention).millisecondsSinceEpoch)
          ?_restore(row),
    ]..sort((first, second) => second.lastUsedAt.compareTo(first.lastUsedAt));
    return records;
  }

  /// 学習記録を保存（同じ学習言語 × 職業は上書き）する。
  Future<void> saveRecord(LearningRecord record) =>
      _database.saveLearningRecord(
        LearningRecordRow(
          learningLanguage: record.learningLanguage.name,
          occupationCode: record.occupation.code,
          sceneIds: jsonEncode(record.practicedSceneIds.toList()),
          presentedVocabularyIds: jsonEncode(
            record.presentedVocabularyIds.toList(),
          ),
          usedVocabularyIds: jsonEncode(record.usedVocabularyIds.toList()),
          hintCounts: jsonEncode({
            for (final MapEntry(:key, :value) in record.hintCounts.entries)
              key.name: value,
          }),
          lastUsedAt: record.lastUsedAt.toUtc().millisecondsSinceEpoch,
        ),
      );

  @override
  Future<void> recordScenarioTurn({
    required LearningLanguage learningLanguage,
    required OccupationSceneCatalog catalog,
    required OccupationScene scene,
    required String userText,
  }) async {
    final existing = (await fetchRecords())
        .where(
          (record) =>
              record.learningLanguage == learningLanguage &&
              record.occupation == catalog.occupation,
        )
        .firstOrNull;
    final usedVocabularyIds = <String>{};
    final normalizedText = unorm.nfkc(userText).toLowerCase();
    for (final item in catalog.scenes.expand((item) => item.vocabulary)) {
      final term = item.terms[learningLanguage];
      if (term == null || term.isEmpty) continue;
      final normalizedTerm = unorm.nfkc(term).toLowerCase();
      final matches = switch (learningLanguage) {
        LearningLanguage.en => RegExp(
          '(?<![\\p{L}\\p{N}])${RegExp.escape(normalizedTerm)}(?![\\p{L}\\p{N}])',
          unicode: true,
        ).hasMatch(normalizedText),
        _ => normalizedText.contains(normalizedTerm),
      };
      if (matches) usedVocabularyIds.add(item.id);
    }
    await saveRecord(
      LearningRecord(
        learningLanguage: learningLanguage,
        occupation: catalog.occupation,
        practicedSceneIds: {...?existing?.practicedSceneIds, scene.sceneId},
        presentedVocabularyIds: {
          ...?existing?.presentedVocabularyIds,
          ...scene.vocabulary.map((item) => item.id),
        },
        usedVocabularyIds: {
          ...?existing?.usedVocabularyIds,
          ...usedVocabularyIds,
        },
        hintCounts: existing?.hintCounts ?? const {},
        lastUsedAt: (clock?.call() ?? DateTime.now()).toUtc(),
      ),
    );
  }

  @override
  Future<void> recordFeedbackHints({
    required LearningLanguage learningLanguage,
    required Occupation occupation,
    required List<FeedbackHint> hints,
  }) async {
    if (hints.isEmpty) return;
    final existing = (await fetchRecords())
        .where(
          (record) =>
              record.learningLanguage == learningLanguage &&
              record.occupation == occupation,
        )
        .firstOrNull;
    final hintCounts = <FeedbackHint, int>{...?existing?.hintCounts};
    for (final hint in hints) {
      hintCounts[hint] = (hintCounts[hint] ?? 0) + 1;
    }
    await saveRecord(
      LearningRecord(
        learningLanguage: learningLanguage,
        occupation: occupation,
        practicedSceneIds: existing?.practicedSceneIds ?? const {},
        presentedVocabularyIds: existing?.presentedVocabularyIds ?? const {},
        usedVocabularyIds: existing?.usedVocabularyIds ?? const {},
        hintCounts: hintCounts,
        lastUsedAt: (clock?.call() ?? DateTime.now()).toUtc(),
      ),
    );
  }

  @override
  Future<void> deleteRecord(
    LearningLanguage learningLanguage,
    Occupation occupation,
  ) => _guard(
    () =>
        _database.deleteLearningRecord(learningLanguage.name, occupation.code),
  );

  @override
  Future<void> deleteAllRecords() => _guard(_database.deleteAllLearningRecords);

  @override
  Future<void> deleteExpired(DateTime now) =>
      _database.deleteLearningRecordsUsedBefore(
        now
            .toUtc()
            .subtract(learningRecordRetention)
            .add(const Duration(milliseconds: 1)),
      );

  Future<void> _guard(Future<void> Function() operation) async {
    try {
      await operation();
    } on Object {
      AppLogger.warning('learning_records_delete_failed');
      throw OccupationLearningFailure.unavailable;
    }
  }

  static LearningRecord? _restore(LearningRecordRow row) {
    final language = LearningLanguage.values
        .where((value) => value.name == row.learningLanguage)
        .firstOrNull;
    final occupation = Occupation.values
        .where((value) => value.code == row.occupationCode)
        .firstOrNull;
    if (language == null || occupation == null) return null;
    try {
      final hints = jsonDecode(row.hintCounts) as Map<String, Object?>;
      return LearningRecord(
        learningLanguage: language,
        occupation: occupation,
        practicedSceneIds: _ids(row.sceneIds),
        usedVocabularyIds: _ids(row.usedVocabularyIds),
        presentedVocabularyIds: _ids(row.presentedVocabularyIds),
        hintCounts: {
          for (final hint in FeedbackHint.values)
            if (hints[hint.name] case final int count) hint: count,
        },
        lastUsedAt: DateTime.fromMillisecondsSinceEpoch(
          row.lastUsedAt,
          isUtc: true,
        ),
      );
    } on FormatException {
      return null;
    } on TypeError {
      return null;
    }
  }

  static Set<String> _ids(String json) =>
      (jsonDecode(json) as List<Object?>).whereType<String>().toSet();
}
