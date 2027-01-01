import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/features/chat/data/drift_chat_session_repository.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:mocktail/mocktail.dart';

class _Database extends Mock implements ConversationDatabase {}

void main() {
  late _Database database;

  setUp(() {
    database = _Database();
    when(
      () => database.persistIndividualHistoryDeletion(any()),
    ).thenAnswer((_) async {});
  });

  test('個別削除が失敗したとき、成功を返さない', () async {
    when(
      () => database.deleteIndividualHistoryAndDailyFeedback('a'),
    ).thenThrow(StateError('db'));
    final repository = DriftChatSessionRepository(database);
    addTearDown(repository.close);

    await expectLater(
      repository.removeConversation('a'),
      throwsA(isA<ChatApiException>()),
    );
  });

  test('保留記録の保存に失敗したとき、削除を実行せず失敗を返す', () async {
    when(
      () => database.persistIndividualHistoryDeletion('a'),
    ).thenThrow(StateError('storage_failed'));
    final repository = DriftChatSessionRepository(database);
    addTearDown(repository.close);

    await expectLater(
      repository.removeConversation('a'),
      throwsA(isA<ChatApiException>()),
    );
    verifyNever(() => database.deleteIndividualHistoryAndDailyFeedback(any()));
  });

  test('永続DBが利用不可なら、メモリの履歴を消しても削除成功を返さない', () async {
    final repository = InMemoryChatSessionRepository(
      persistentHistoryUnavailable: true,
    );
    addTearDown(repository.close);

    await expectLater(
      repository.removeConversation('a'),
      throwsA(isA<ChatApiException>()),
    );
    await expectLater(
      repository.removeAllConversations(),
      throwsA(isA<ChatApiException>()),
    );
  });

  test('全件削除が失敗したとき、鍵交換をせず失敗を返し、再試行できる', () async {
    var attempts = 0;
    var rotations = 0;
    when(() => database.deleteAllConversations()).thenAnswer((_) async {
      if (attempts++ == 0) throw StateError('db');
    });
    final repository = DriftChatSessionRepository(
      database,
      rotateKey: () async => rotations++,
    );
    addTearDown(repository.close);

    await expectLater(
      repository.removeAllConversations(),
      throwsA(isA<ChatApiException>()),
    );
    expect(rotations, 0);
    await repository.removeAllConversations();
    expect(rotations, 1);
  });

  test('鍵交換が失敗したとき、全件削除の成功を返さない', () async {
    when(() => database.deleteAllConversations()).thenAnswer((_) async {});
    final repository = DriftChatSessionRepository(
      database,
      rotateKey: () async => throw StateError('key'),
    );
    addTearDown(repository.close);

    await expectLater(
      repository.removeAllConversations(),
      throwsA(isA<ChatApiException>()),
    );
  });
}
