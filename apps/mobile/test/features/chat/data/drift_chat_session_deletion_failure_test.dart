import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/features/chat/data/drift_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:mocktail/mocktail.dart';

class _Database extends Mock implements ConversationDatabase {}

void main() {
  late _Database database;

  setUp(() {
    database = _Database();
  });

  test('個別削除が失敗したとき、成功を返さない', () async {
    when(() => database.deleteConversation('a')).thenThrow(StateError('db'));
    final repository = DriftChatSessionRepository(database);
    addTearDown(repository.close);

    await expectLater(
      repository.removeConversation('a'),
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
