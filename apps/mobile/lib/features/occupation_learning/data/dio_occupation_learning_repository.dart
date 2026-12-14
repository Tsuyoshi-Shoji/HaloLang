import 'package:dio/dio.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';

/// 場面カタログをサーバーから取得する。学習記録は端末内 DB で扱う。
class DioOccupationLearningRepository implements OccupationSceneSource {
  const DioOccupationLearningRepository(this._api);

  final ApiClient _api;
  static final _sceneId = RegExp(r'^[a-z][a-z0-9_]{1,47}$');

  static const _languageCodes = {
    LearningLanguage.ja: 'ja',
    LearningLanguage.en: 'en',
    LearningLanguage.zh: 'zh-Hans',
    LearningLanguage.ko: 'ko',
  };

  static const _displayCodes = {
    SceneDisplayLanguage.ja: 'ja',
    SceneDisplayLanguage.en: 'en',
    SceneDisplayLanguage.zhHans: 'zh-Hans',
    SceneDisplayLanguage.ko: 'ko',
  };

  @override
  Future<OccupationSceneCatalog> fetchScenes(Occupation occupation) async {
    if (!occupation.hasScenarios) throw OccupationLearningFailure.notFound;
    final data = await _request(
      'GET',
      '/v1/occupations/${occupation.code}/scenes',
    );
    if (data case {
      'occupation': final String code,
      'scenes': final List<Object?> scenes,
    } when code == occupation.code && scenes.isNotEmpty) {
      final parsed = [for (final scene in scenes) _scene(scene)];
      final ids = parsed.map((scene) => scene.sceneId).toSet();
      if (ids.length != parsed.length) {
        throw OccupationLearningFailure.unavailable;
      }
      return OccupationSceneCatalog(occupation: occupation, scenes: parsed);
    }
    throw OccupationLearningFailure.unavailable;
  }

  Future<Object?> _request(String method, String path) async {
    try {
      final response = await _api.request(method, path);
      if (response.statusCode == 200) {
        return response.data;
      }
      throw switch (response.statusCode) {
        404 => OccupationLearningFailure.notFound,
        429 => OccupationLearningFailure.rateLimited,
        _ => OccupationLearningFailure.unavailable,
      };
    } on DioException {
      throw OccupationLearningFailure.unavailable;
    } on ApiAuthFailure {
      throw OccupationLearningFailure.unavailable;
    }
  }

  OccupationScene _scene(Object? data) {
    if (data case {
      'sceneId': final String sceneId,
      'display': final Map<String, Object?> display,
      'vocabulary': final List<Object?> vocabulary,
    } when _sceneId.hasMatch(sceneId)) {
      final parsedDisplay = <SceneDisplayLanguage, SceneDisplay>{};
      for (final MapEntry(key: language, value: code)
          in _displayCodes.entries) {
        if (display[code] case {
          'title': final String title,
          'counterpart': final String counterpart,
          'goal': final String goal,
        } when title.isNotEmpty && counterpart.isNotEmpty && goal.isNotEmpty) {
          parsedDisplay[language] = SceneDisplay(
            title: title,
            counterpart: counterpart,
            goal: goal,
          );
        } else {
          throw OccupationLearningFailure.unavailable;
        }
      }
      return OccupationScene(
        sceneId: sceneId,
        display: parsedDisplay,
        vocabulary: [for (final item in vocabulary) _vocabulary(item)],
      );
    }
    throw OccupationLearningFailure.unavailable;
  }

  ScenarioVocabulary _vocabulary(Object? data) {
    if (data case {
      'id': final String id,
      'terms': final Map<String, Object?> terms,
    } when id.isNotEmpty) {
      final parsed = <LearningLanguage, String>{};
      for (final MapEntry(key: language, value: code)
          in _languageCodes.entries) {
        final term = terms[code];
        if (term is! String || term.isEmpty) {
          throw OccupationLearningFailure.unavailable;
        }
        parsed[language] = term;
      }
      return ScenarioVocabulary(id: id, terms: parsed);
    }
    throw OccupationLearningFailure.unavailable;
  }
}
