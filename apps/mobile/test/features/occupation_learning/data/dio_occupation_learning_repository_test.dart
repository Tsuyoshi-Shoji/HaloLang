import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/occupation_learning/data/dio_occupation_learning_repository.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:mocktail/mocktail.dart';

class _Api extends Mock implements ApiClient {}

Map<String, Object?> _display(String title) => {
  for (final code in ['ja', 'en', 'zh-Hans', 'ko'])
    code: {'title': '$title-$code', 'counterpart': '顧客', 'goal': '目標'},
};

void main() {
  late _Api api;
  late DioOccupationLearningRepository repository;

  setUp(() {
    api = _Api();
    repository = DioOccupationLearningRepository(api);
  });

  void respond(String method, String path, int status, [Object? data]) {
    when(() => api.request(method, path)).thenAnswer(
      (_) async => Response(
        requestOptions: RequestOptions(path: path),
        statusCode: status,
        data: data,
      ),
    );
  }

  test('場面カタログを取得したとき、表示文言と4言語の語彙を復元する', () async {
    respond('GET', '/v1/occupations/sales/scenes', 200, {
      'occupation': 'sales',
      'scenes': [
        {
          'sceneId': 'first_visit',
          'display': _display('初回訪問'),
          'vocabulary': [
            {
              'id': 'quote',
              'terms': {
                'ja': '見積もり',
                'en': 'quote',
                'zh-Hans': '报价',
                'ko': '견적',
              },
            },
          ],
        },
      ],
    });

    final catalog = await repository.fetchScenes(Occupation.sales);

    final scene = catalog.sceneById('first_visit')!;
    expect(scene.displayFor(SceneDisplayLanguage.zhHans).title, '初回訪問-zh-Hans');
    expect(catalog.vocabularyById('quote')?.terms[LearningLanguage.zh], '报价');
  });

  test('場面の表示文言が欠けているとき、取得失敗として扱う', () async {
    respond('GET', '/v1/occupations/sales/scenes', 200, {
      'occupation': 'sales',
      'scenes': [
        {
          'sceneId': 'first_visit',
          'display': {..._display('初回訪問')}..remove('ko'),
          'vocabulary': <Object?>[],
        },
      ],
    });

    await expectLater(
      repository.fetchScenes(Occupation.sales),
      throwsA(OccupationLearningFailure.unavailable),
    );
  });

  test('シナリオのない職業のとき、通信せず notFound にする', () async {
    await expectLater(
      repository.fetchScenes(Occupation.none),
      throwsA(OccupationLearningFailure.notFound),
    );
    verifyNever(() => api.request(any(), any()));
  });
}
