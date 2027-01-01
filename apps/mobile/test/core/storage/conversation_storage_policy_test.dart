import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/storage/conversation_storage_policy.dart';
import 'package:mocktail/mocktail.dart';

class _Database extends Mock implements ConversationDatabase {}

void main() {
  setUpAll(() => registerFallbackValue(() async {}));

  late _Database database;
  var policy = 0;
  var hasData = false;
  var scrubFails = false;
  var deleteCount = 0;

  setUp(() {
    database = _Database();
    policy = 0;
    hasData = false;
    scrubFails = false;
    deleteCount = 0;
    when(database.readStoragePolicy).thenAnswer((_) async => policy);
    when(database.hasHistoryData).thenAnswer((_) async => hasData);
    when(() => database.writeStoragePolicy(any())).thenAnswer((
      invocation,
    ) async {
      policy = invocation.positionalArguments[0] as int;
    });
    when(database.deleteAllConversations).thenAnswer((_) async {
      deleteCount++;
      hasData = false;
    });
    when(database.scrubHistoryPages).thenAnswer((_) async {
      if (scrubFails) throw StateError('scrub_failed');
    });
    when(() => database.transaction<void>(any())).thenAnswer((
      invocation,
    ) async {
      final savedPolicy = policy;
      final savedData = hasData;
      try {
        await (invocation.positionalArguments[0] as Future<void> Function())();
      } on Object {
        policy = savedPolicy;
        hasData = savedData;
        rethrow;
      }
    });
  });

  Future<void> run({bool closedTest = false, bool release = false}) =>
      ConversationStoragePolicy(
        database,
        isClosedTest: closedTest,
        isRelease: release,
      ).run();

  test('由来不明の旧会話DBは商用利用前に消去する', () async {
    hasData = true;

    await run(release: true);

    expect(hasData, isFalse);
    expect(deleteCount, 1);
    expect(policy, isNot(0));
  });

  test('既存記録があるDBをテスト構成で開いても、テスト由来と推測しない', () async {
    hasData = true;
    await run(closedTest: true);

    await run(release: true);

    expect(hasData, isFalse);
    expect(deleteCount, 1);
  });

  test('未知の方針版は開発構成でも利用せず、記録を消さない', () async {
    policy = 0x484c0201;
    hasData = true;

    await expectLater(run(), throwsStateError);

    expect(hasData, isTrue);
    expect(deleteCount, 0);
  });

  test('商用DBをテスト構成で開いて由来を混在させず、商用記録も消さない', () async {
    await run(release: true);
    hasData = true;

    await expectLater(run(closedTest: true), throwsStateError);

    expect(hasData, isTrue);
    expect(deleteCount, 0);
    await run(release: true);
    expect(hasData, isTrue);
  });

  test('既知のテスト由来は商用初回に消し、整理中断は次回再試行する', () async {
    await run(closedTest: true);
    hasData = true;
    scrubFails = true;

    await expectLater(run(release: true), throwsStateError);
    expect(hasData, isFalse);
    final incompletePolicy = policy;

    scrubFails = false;
    await run(release: true);
    expect(policy, isNot(incompletePolicy));
    expect(deleteCount, 2);

    hasData = true;
    await run(release: true);
    expect(hasData, isTrue);
    expect(deleteCount, 2);
  });
}
