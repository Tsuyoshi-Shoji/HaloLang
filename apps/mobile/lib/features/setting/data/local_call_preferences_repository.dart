import 'dart:convert';

import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/setting/domain/call_preferences_repository.dart';

class LocalCallPreferencesRepository implements CallPreferencesRepository {
  const LocalCallPreferencesRepository(this._store);

  static const key = 'halolang.call_preferences.v1';
  final SettingsStore _store;

  @override
  Future<Result<CallPreferences>> load() async {
    final result = await _store.read(key);
    switch (result) {
      case Failure(:final kind):
        return Failure(kind);
      case Success(value: null):
        return const Success(defaultCallPreferences);
      case Success(value: final String value):
        try {
          final Object? decoded = jsonDecode(value);
          if (decoded case {
            'schemaVersion': 1,
            'subtitles': final bool subtitles,
            'translation': final bool translation,
            'feedback': final bool feedback,
          }) {
            return Success((
              subtitles: subtitles,
              translation: translation,
              feedback: feedback && decoded['feedbackNoticeVersion'] == 1,
            ));
          }
        } on FormatException {
          AppLogger.warning('call_preferences_invalid');
          return const Failure(FailureKind.corruptData);
        }
        AppLogger.warning('call_preferences_invalid');
        return const Failure(FailureKind.corruptData);
    }
  }

  @override
  Future<Result<void>> save(CallPreferences preferences) => _store.write(
    key,
    jsonEncode({
      'schemaVersion': 1,
      'subtitles': preferences.subtitles,
      'translation': preferences.translation,
      'feedback': preferences.feedback,
      'feedbackNoticeVersion': 1,
    }),
  );
}
