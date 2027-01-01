import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:halolang/core/database/app_database.dart';

enum LearningRecordOrigin { closedTest, development, legacyUnknown, commercial }

/// 設定DBを保持し、照合済みの学習記録だけをバックアップ除外先へ移す。
///
/// 呼出側は起動時の共有排他を取得し、成功するまで学習記録をDIへ公開しない。
class LearningRecordSeparation {
  const LearningRecordSeparation({
    required this.source,
    required this.destination,
    required this.newRecordOrigin,
    required this.scrubSource,
    required this.scrubDestination,
  });

  static const sourceMarkerKey = 'halolang.learning_records.detached';
  static const destinationMarkerKey = 'halolang.learning_records.policy';
  static const _copied = 'v1:copied';
  static const _complete = 'v1:complete';

  final AppDatabase source;
  final AppDatabase destination;
  final LearningRecordOrigin newRecordOrigin;
  final Future<void> Function() scrubSource;
  final Future<void> Function() scrubDestination;

  Future<void> run() async {
    var sourceMarker = await source.readSetting(sourceMarkerKey);
    if (sourceMarker != null &&
        sourceMarker != _copied &&
        sourceMarker != _complete) {
      throw StateError('unknown_learning_record_source_version');
    }
    final sourceRows = await source.loadLearningRecords();
    final destinationRows = await destination.loadLearningRecords();
    final marker = await destination.readSetting(destinationMarkerKey);
    final parts = marker?.split(':');
    final LearningRecordOrigin origin;
    final bool isReady;
    if (parts == null) {
      if (destinationRows.isNotEmpty || sourceMarker == _copied) {
        throw StateError('unclassified_learning_record_destination');
      }
      origin = sourceRows.isEmpty
          ? newRecordOrigin
          : LearningRecordOrigin.legacyUnknown;
      isReady = false;
    } else {
      if (parts.length < 3 ||
          parts[0] != 'v1' ||
          !const ['copying', 'ready'].contains(parts[1])) {
        throw StateError('unknown_learning_record_destination_version');
      }
      final knownOrigin = LearningRecordOrigin.values
          .where((value) => value.name == parts[2])
          .firstOrNull;
      if (knownOrigin == null) {
        throw StateError('unknown_learning_record_origin');
      }
      origin = knownOrigin;
      isReady = parts[1] == 'ready';
      if ((isReady && parts.length != 3) ||
          (!isReady &&
              (parts.length != 4 ||
                  parts[3] != _fingerprint(destinationRows)))) {
        throw StateError('learning_record_copy_verification_failed');
      }
    }
    if (origin != newRecordOrigin &&
        origin != LearningRecordOrigin.legacyUnknown &&
        !(newRecordOrigin == LearningRecordOrigin.commercial &&
            (origin == LearningRecordOrigin.closedTest ||
                origin == LearningRecordOrigin.development))) {
      throw StateError('learning_record_build_origin_mismatch');
    }

    if (sourceRows.isNotEmpty && (sourceMarker != null || isReady)) {
      await source.transaction<void>(() async {
        if (await source.readSetting(sourceMarkerKey) != sourceMarker ||
            !_sameRows(sourceRows, await source.loadLearningRecords())) {
          throw StateError('learning_record_source_changed');
        }
        await source.deleteAllLearningRecords();
        await source.writeSetting(sourceMarkerKey, _copied);
      });
      sourceMarker = _copied;
    }

    if (!isReady) {
      if (sourceMarker == null) {
        if (destinationRows.isNotEmpty &&
            !_sameRows(sourceRows, destinationRows)) {
          throw StateError('conflicting_learning_record_copy');
        }
        await destination.transaction<void>(() async {
          for (final row in sourceRows) {
            await destination.saveLearningRecord(row);
          }
          await destination.writeSetting(
            destinationMarkerKey,
            'v1:copying:${origin.name}:${_fingerprint(sourceRows)}',
          );
        });
        if (!_sameRows(sourceRows, await destination.loadLearningRecords())) {
          throw StateError('learning_record_copy_verification_failed');
        }
        await source.transaction<void>(() async {
          if (await source.readSetting(sourceMarkerKey) != null ||
              !_sameRows(sourceRows, await source.loadLearningRecords())) {
            throw StateError('learning_record_source_changed');
          }
          await source.deleteAllLearningRecords();
          await source.writeSetting(sourceMarkerKey, _copied);
        });
      } else if (sourceMarker != _copied && sourceMarker != _complete) {
        throw StateError('learning_record_migration_incomplete');
      }
    }
    if (sourceMarker != _complete) {
      // コピー確定後の中断は、旧ページとWALの消去を再試行してから利用を許す。
      await scrubSource();
      await source.writeSetting(sourceMarkerKey, _complete);
    }
    var readyOrigin = origin;
    if ((newRecordOrigin == LearningRecordOrigin.commercial &&
            origin != LearningRecordOrigin.commercial) ||
        (!isReady && origin == LearningRecordOrigin.commercial)) {
      await destination.transaction<void>(() async {
        await destination.deleteAllLearningRecords();
        await destination.writeSetting(
          destinationMarkerKey,
          'v1:copying:commercial:${_fingerprint(const [])}',
        );
      });
      await scrubDestination();
      readyOrigin = LearningRecordOrigin.commercial;
    }
    await destination.transaction<void>(() async {
      await destination.writeSetting(
        destinationMarkerKey,
        'v1:ready:${readyOrigin.name}',
      );
    });
  }

  static String _fingerprint(List<LearningRecordRow> rows) {
    final sorted = [...rows]
      ..sort((first, second) {
        final language = first.learningLanguage.compareTo(
          second.learningLanguage,
        );
        return language != 0
            ? language
            : first.occupationCode.compareTo(second.occupationCode);
      });
    return sha256
        .convert(
          utf8.encode(jsonEncode(sorted.map((row) => row.toJson()).toList())),
        )
        .toString();
  }

  static bool _sameRows(
    List<LearningRecordRow> first,
    List<LearningRecordRow> second,
  ) {
    if (first.length != second.length) return false;
    final indexed = {
      for (final row in first) (row.learningLanguage, row.occupationCode): row,
    };
    return second.every(
      (row) => indexed[(row.learningLanguage, row.occupationCode)] == row,
    );
  }
}
