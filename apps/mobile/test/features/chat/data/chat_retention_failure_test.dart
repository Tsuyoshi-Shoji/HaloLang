import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/features/chat/data/drift_chat_session_repository.dart';
import 'package:mocktail/mocktail.dart';

class _Database extends Mock implements ConversationDatabase {}

void main() {
  setUpAll(() => registerFallbackValue(DateTime.utc(2020)));

  test('削除失敗や再読込後も期限切れ・未来の会話を表示しない', () async {
    var now = DateTime.utc(2026, 12, 21);
    final database = _Database();
    ConversationRow row(String id, DateTime updatedAt) => ConversationRow(
      id: id,
      kind: 'chat',
      partnerId: 'en_male',
      learningLanguage: 'en',
      conversationMode: 'daily',
      occupationCode: null,
      sceneId: null,
      title: null,
      createdAt: updatedAt.millisecondsSinceEpoch,
      updatedAt: updatedAt.millisecondsSinceEpoch,
      hasRequested: true,
    );
    final cutoff = now.subtract(const Duration(days: 90));
    final rows = [
      (
        row('expired', cutoff.subtract(const Duration(milliseconds: 1))),
        <MessageRow>[],
      ),
      (row('boundary', cutoff), <MessageRow>[]),
      (row('future', now.add(const Duration(seconds: 1))), <MessageRow>[]),
      (row('valid', now.subtract(const Duration(days: 89))), <MessageRow>[]),
    ];
    when(database.loadConversations).thenAnswer((_) async => rows);
    when(
      () => database.deleteConversationsUpdatedBefore(any()),
    ).thenThrow(StateError('delete failed'));
    final repository = DriftChatSessionRepository(database, clock: () => now);
    await repository.load();
    expect(repository.getConversations().map((item) => item.id), [
      'valid',
      'boundary',
    ]);
    await expectLater(repository.deleteExpired(now), throwsStateError);
    await repository.load();
    expect(repository.findConversation('boundary'), isNotNull);
    expect(repository.findConversation('expired'), isNull);
    expect(repository.findConversation('future'), isNull);
    now = now.subtract(const Duration(days: 100));
    expect(repository.getConversations(), isEmpty);
    await repository.close();
  });

  test('期限削除中の後続削除は完了を待ち、失敗後もキューを利用できる', () async {
    final now = DateTime.utc(2026, 12, 21);
    final database = _Database();
    final started = Completer<void>();
    final release = Completer<void>();
    when(() => database.deleteConversationsUpdatedBefore(any())).thenAnswer((
      _,
    ) async {
      started.complete();
      await release.future;
      throw StateError('delete failed');
    });
    when(
      () => database.deleteIndividualHistoryAndDailyFeedback(any()),
    ).thenAnswer((_) async {});
    when(
      () => database.persistIndividualHistoryDeletion(any()),
    ).thenAnswer((_) async {});
    final repository = DriftChatSessionRepository(database, clock: () => now);
    final retention = repository.deleteExpired(now);
    final failure = expectLater(retention, throwsStateError);
    await started.future;
    final removal = repository.removeConversation('id');
    verify(() => database.beginIndividualHistoryDeletion('id')).called(1);
    verify(() => database.persistIndividualHistoryDeletion('id')).called(1);
    await Future<void>.delayed(Duration.zero);
    verifyNever(() => database.deleteIndividualHistoryAndDailyFeedback(any()));
    release.complete();
    await failure;
    await removal;
    verify(
      () => database.deleteIndividualHistoryAndDailyFeedback('id'),
    ).called(1);
    await repository.close();
  });
}
