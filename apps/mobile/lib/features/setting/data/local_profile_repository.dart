import 'dart:convert';

import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:image/image.dart' as image;

class LocalProfileRepository implements ProfileRepository {
  const LocalProfileRepository(this._store);

  final SettingsStore _store;
  static const profileKey = 'halolang.profile.v1';

  @override
  Future<Result<Profile?>> load() async {
    final result = await _store.read(profileKey);
    switch (result) {
      case Failure(:final kind):
        return Failure(kind);
      case Success(value: null):
        return const Success(null);
      case Success(value: final String value):
        try {
          final Object? decoded = jsonDecode(value);
          if (decoded case {
            'schemaVersion': 1,
            'setupCompleted': true,
            'displayName': final String displayName,
            'learningLanguage': final String languageCode,
            'conversationMode': final String modeCode,
          }) {
            final language = LearningLanguage.values
                .where((value) => value.name == languageCode)
                .firstOrNull;
            final mode = ConversationMode.values
                .where((value) => value.name == modeCode)
                .firstOrNull;
            final occupationValue = decoded['occupation'];
            final birthDateValue = decoded['birthDate'];
            final occupation = Occupation.values
                .where((value) => value.code == occupationValue)
                .firstOrNull;
            DateTime? birthDate;
            if (birthDateValue is String &&
                RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(birthDateValue)) {
              birthDate = DateTime.tryParse(birthDateValue);
              if (birthDate != null &&
                  birthDate.toIso8601String().substring(0, 10) !=
                      birthDateValue) {
                birthDate = null;
              }
            }
            if (isValidDisplayName(displayName) &&
                language != null &&
                mode != null &&
                (occupationValue == null || occupation != null) &&
                (birthDateValue == null || birthDate != null) &&
                isValidStoredBirthDate(birthDate)) {
              return Success((
                displayName: displayName.trim(),
                learningLanguage: language,
                conversationMode: mode,
                occupation: occupation,
                birthDate: birthDate,
              ));
            }
          }
        } on FormatException {
          AppLogger.warning('profile_json_invalid');
          return const Failure(FailureKind.corruptData);
        }
        AppLogger.warning('profile_state_invalid');
        return const Failure(FailureKind.corruptData);
    }
  }

  @override
  Future<Result<void>> save(Profile profile) => saveWithPhoto(profile, null);

  @override
  Future<Result<String?>> loadPhoto() async {
    final result = await _store.read(profileKey);
    switch (result) {
      case Failure(:final kind):
        return Failure(kind);
      case Success(value: null):
        return const Success(null);
      case Success(value: final String value):
        try {
          final Object? decoded = jsonDecode(value);
          if (decoded case {'photo': final String photo}) {
            final bytes = base64Decode(photo);
            if (bytes.isNotEmpty && bytes.length <= 256 * 1024) {
              final decoder = image.JpegDecoder(maxPixels: 512 * 512);
              final info = decoder.startDecode(bytes);
              if (info != null &&
                  info.width <= 512 &&
                  info.height <= 512 &&
                  decoder.decodeFrame(0) != null) {
                return Success(photo);
              }
            }
            return const Failure(FailureKind.corruptData);
          }
          if (decoded is Map && !decoded.containsKey('photo')) {
            return const Success(null);
          }
        } on FormatException {
          return const Failure(FailureKind.corruptData);
        } on image.ImageException {
          return const Failure(FailureKind.corruptData);
        }
        return const Failure(FailureKind.corruptData);
    }
  }

  @override
  Future<Result<void>> saveWithPhoto(Profile profile, String? photo) {
    // 完了フラグとプロフィールを同じ書き込みで確定し、片方だけの保存を防ぐ。
    return _store.write(
      profileKey,
      jsonEncode({
        'schemaVersion': 1,
        'setupCompleted': true,
        'displayName': profile.displayName,
        'learningLanguage': profile.learningLanguage.name,
        'conversationMode': profile.conversationMode.name,
        'occupation': ?profile.occupation?.code,
        'birthDate': ?profile.birthDate?.toIso8601String().substring(0, 10),
        'photo': ?photo,
      }),
    );
  }
}
