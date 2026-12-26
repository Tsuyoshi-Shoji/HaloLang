import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/application/call_history_deletion_coordinator.dart';
import 'package:halolang/features/calling/domain/call_history_deletion_hold_store.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';

void main() {
  test('封止できない通話があると削除せず、新規通話を許可しない', () async {
    final holdStore = _HoldStore();
    final coordinator = CallHistoryDeletionCoordinator(holdStore);
    final participant = Object();
    coordinator.register(
      participant,
      CallHistoryDeletionParticipant(
        sealHistoryWrites: () async => false,
        hasUnconfirmedCall: () => true,
      ),
    );
    var deletionStarted = false;

    await expectLater(
      coordinator.deleteAllHistory(() async {
        deletionStarted = true;
      }),
      throwsA(isA<ChatApiException>()),
    );

    expect(deletionStarted, isFalse);
    expect(holdStore.blocked, isFalse);
    expect(await coordinator.canStartCall(), isTrue);
  });

  test('停止未確認の通話を封止して削除した後は永続保留し、新規通話を拒否する', () async {
    final holdStore = _HoldStore();
    final coordinator = CallHistoryDeletionCoordinator(holdStore);
    final participant = Object();
    final events = <String>[];
    coordinator.register(
      participant,
      CallHistoryDeletionParticipant(
        sealHistoryWrites: () async {
          events.add('seal');
          return true;
        },
        hasUnconfirmedCall: () => true,
      ),
    );

    await coordinator.deleteAllHistory(() async => events.add('delete'));

    expect(events, ['seal', 'delete']);
    expect(holdStore.blocked, isTrue);
    expect(await coordinator.canStartCall(), isFalse);
    expect(
      await CallHistoryDeletionCoordinator(holdStore).canStartCall(),
      isFalse,
    );
  });

  test('通話がなければ全履歴を削除して新規通話を許可する', () async {
    final holdStore = _HoldStore();
    final coordinator = CallHistoryDeletionCoordinator(holdStore);
    var deletionCount = 0;

    await coordinator.deleteAllHistory(() async => deletionCount++);

    expect(deletionCount, 1);
    expect(holdStore.blocked, isFalse);
    expect(await coordinator.canStartCall(), isTrue);
  });

  test('同時の削除要求は同じ処理を待ち、履歴削除を一度だけ呼ぶ', () async {
    final holdStore = _HoldStore();
    final coordinator = CallHistoryDeletionCoordinator(holdStore);
    final entered = Completer<void>();
    final release = Completer<void>();
    var deletionCount = 0;
    Future<void> deleteHistory() async {
      deletionCount++;
      entered.complete();
      await release.future;
    }

    final first = coordinator.deleteAllHistory(deleteHistory);
    await entered.future;
    final second = coordinator.deleteAllHistory(deleteHistory);
    release.complete();
    await Future.wait([first, second]);

    expect(deletionCount, 1);
  });

  test('保留ストレージの読取に失敗したときは新規通話を拒否する', () async {
    final coordinator = CallHistoryDeletionCoordinator(
      _HoldStore()..failRead = true,
    );

    await expectLater(
      coordinator.canStartCall(),
      throwsA(isA<ChatApiException>()),
    );
  });

  test('保留マーカーを書けないときは履歴削除へ進まない', () async {
    final holdStore = _HoldStore()..failWrite = true;
    final coordinator = CallHistoryDeletionCoordinator(holdStore);
    coordinator.register(
      Object(),
      CallHistoryDeletionParticipant(
        sealHistoryWrites: () async => true,
        hasUnconfirmedCall: () => true,
      ),
    );
    var deletionStarted = false;

    await expectLater(
      coordinator.deleteAllHistory(() async => deletionStarted = true),
      throwsA(isA<ChatApiException>()),
    );

    expect(deletionStarted, isFalse);
  });
}

class _HoldStore implements CallHistoryDeletionHoldStore {
  bool blocked = false;
  bool failRead = false;
  bool failWrite = false;

  @override
  Future<bool> isBlocked() async {
    if (failRead) throw Exception('read');
    return blocked;
  }

  @override
  Future<void> block() async {
    if (failWrite) throw Exception('write');
    blocked = true;
  }
}
