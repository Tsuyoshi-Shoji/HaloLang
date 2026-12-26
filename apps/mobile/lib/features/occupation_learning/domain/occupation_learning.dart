import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';

/// 場面カードの表示文言。サーバーから表示言語ごとに受け取る。
class SceneDisplay {
  const SceneDisplay({
    required this.title,
    required this.counterpart,
    required this.goal,
  });

  final String title;
  final String counterpart;
  final String goal;
}

/// 場面の表示に使う言語。UI 表示言語から選び、学習言語とは無関係。
enum SceneDisplayLanguage { ja, en, zhHans, ko }

class ScenarioVocabulary {
  ScenarioVocabulary({
    required this.id,
    required Map<LearningLanguage, String> terms,
  }) : terms = Map.unmodifiable(terms);

  final String id;
  final Map<LearningLanguage, String> terms;
}

class OccupationScene {
  OccupationScene({
    required this.sceneId,
    required Map<SceneDisplayLanguage, SceneDisplay> display,
    required List<ScenarioVocabulary> vocabulary,
  }) : display = Map.unmodifiable(display),
       vocabulary = List.unmodifiable(vocabulary);

  final String sceneId;
  final Map<SceneDisplayLanguage, SceneDisplay> display;
  final List<ScenarioVocabulary> vocabulary;

  SceneDisplay displayFor(SceneDisplayLanguage language) =>
      display[language] ?? display.values.first;
}

class OccupationSceneCatalog {
  OccupationSceneCatalog({
    required this.occupation,
    required List<OccupationScene> scenes,
  }) : scenes = List.unmodifiable(scenes);

  final Occupation occupation;
  final List<OccupationScene> scenes;

  OccupationScene? sceneById(String sceneId) =>
      scenes.where((scene) => scene.sceneId == sceneId).firstOrNull;

  ScenarioVocabulary? vocabularyById(String id) => scenes
      .expand((scene) => scene.vocabulary)
      .where((item) => item.id == id)
      .firstOrNull;
}

/// 学習記録。会話本文は含まず、場面・語彙の ID と回数だけを持つ。
class LearningRecord {
  LearningRecord({
    required this.learningLanguage,
    required this.occupation,
    required Set<String> practicedSceneIds,
    required Set<String> usedVocabularyIds,
    required Set<String> presentedVocabularyIds,
    required Map<FeedbackHint, int> hintCounts,
    required this.lastUsedAt,
  }) : practicedSceneIds = Set.unmodifiable(practicedSceneIds),
       usedVocabularyIds = Set.unmodifiable(usedVocabularyIds),
       presentedVocabularyIds = Set.unmodifiable(presentedVocabularyIds),
       hintCounts = Map.unmodifiable(hintCounts);

  final LearningLanguage learningLanguage;
  final Occupation occupation;
  final Set<String> practicedSceneIds;
  final Set<String> usedVocabularyIds;
  final Set<String> presentedVocabularyIds;
  final Map<FeedbackHint, int> hintCounts;
  final DateTime lastUsedAt;

  /// 提示済みだが、まだ利用者の発言で使われていない語彙。
  Set<String> get reviewVocabularyIds =>
      presentedVocabularyIds.difference(usedVocabularyIds);
}

enum OccupationLearningFailure implements Exception {
  notFound,
  rateLimited,
  unavailable,
}

/// 職業別シナリオの場面カタログ（サーバー配信）。
abstract interface class OccupationSceneSource {
  Future<OccupationSceneCatalog> fetchScenes(Occupation occupation);
}

/// 場面カタログ（サーバー）と学習記録（端末内 DB）をまとめて扱う。
abstract interface class OccupationLearningRepository
    implements OccupationSceneSource {
  Future<List<LearningRecord>> fetchRecords();
  Future<void> recordScenarioTurn({
    required LearningLanguage learningLanguage,
    required OccupationSceneCatalog catalog,
    required OccupationScene scene,
    required String userText,
  });
  Future<void> recordFeedbackHints({
    required LearningLanguage learningLanguage,
    required Occupation occupation,
    required List<FeedbackHint> hints,
  });
  Future<void> deleteRecord(
    LearningLanguage learningLanguage,
    Occupation occupation,
  );
  Future<void> deleteAllRecords();
}
