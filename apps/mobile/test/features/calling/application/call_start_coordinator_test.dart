import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/application/call_start_coordinator.dart'
    as implementation;
import 'package:halolang/features/calling/data/secure_pending_call_start_store.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:mocktail/mocktail.dart';

import '../../../support/startup_test_support.dart';

class _Gateway extends Mock implements CallStartPermitGateway {}

class _Store extends Mock implements PendingCallStartStore {}

class _TestLock implements PendingCallStartLock {
  @override
  Future<T> runExclusive<T>(Future<T> Function() operation) => operation();
}

class _TrackingLock implements PendingCallStartLock {
  int entries = 0;
  @override
  Future<T> runExclusive<T>(Future<T> Function() operation) async {
    entries++;
    return operation();
  }
}

class _FailingLock implements PendingCallStartLock {
  @override
  Future<T> runExclusive<T>(Future<T> Function() operation) =>
      Future<T>.error(StateError('lock unavailable'));
}

class CallStartCoordinator extends implementation.CallStartCoordinator {
  CallStartCoordinator(super.gateway, super.store, {super.clock})
    : super(lock: _TestLock());
}

void main() {
  const request = RealtimeCallRequest(
    learningLanguage: LearningLanguage.ja,
    conversationMode: ConversationMode.daily,
    voiceType: CallVoiceType.female,
  );
  const permit = CallStartPermit(
    callId: '01234567-89ab-4cde-8123-456789abcdef',
    permit: 'signed-permit',
    expiresAtMs: 200000,
  );
  const secondPermit = CallStartPermit(
    callId: '11234567-89ab-4cde-8123-456789abcdef',
    permit: 'second-signed-permit',
    expiresAtMs: 200000,
  );
  late _Gateway gateway;
  late _Store store;
  String? saved;

  setUpAll(() {
    registerFallbackValue(permit);
    registerFallbackValue(request);
  });

  setUp(() {
    gateway = _Gateway();
    store = _Store();
    saved = null;
    when(() => store.read()).thenAnswer((_) async => saved);
    when(() => store.write(any())).thenAnswer((invocation) async {
      saved = invocation.positionalArguments.single as String;
    });
    when(() => store.clearIfMatches(any())).thenAnswer((_) async => false);
    when(() => gateway.issue()).thenAnswer((_) async => permit);
    when(() => gateway.sendStart(any(), any())).thenAnswer((_) async {});
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.unknown);
    when(() => gateway.requestStop(any())).thenAnswer((_) async {});
  });

  test('発行応答は必要な型の値だけを受け取る', () {
    final parsed = CallStartPermit.fromJson({
      'callId': permit.callId,
      'permit': permit.permit,
      'expiresAtMs': permit.expiresAtMs,
    });
    expect(parsed?.callId, permit.callId);
    expect(parsed?.permit, permit.permit);
    expect(parsed?.expiresAtMs, permit.expiresAtMs);
    expect(
      CallStartPermit.fromJson({
        'callId': permit.callId,
        'permit': permit.permit,
        'expiresAtMs': '200000',
      }),
      isNull,
    );
    expect(CallStartPermit.fromJson({'callId': permit.callId}), isNull);
  });

  test('開始前に許可を保存し、送信成功後も保留して二重起動しない', () async {
    when(() => gateway.sendStart(any(), any())).thenAnswer((_) async {
      final record = jsonDecode(saved!) as Map<String, Object?>;
      expect(record['callId'], permit.callId);
      expect(record['permit'], permit.permit);
      expect(record['expiresAtMs'], permit.expiresAtMs);
    });
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    verify(() => gateway.issue()).called(1);
    verify(() => gateway.sendStart(permit, request)).called(1);
  });

  test('送信結果不明と再起動後の照会失敗では保留し新しい許可を取得しない', () async {
    when(
      () => gateway.sendStart(any(), any()),
    ).thenThrow(TimeoutException('unknown'));
    when(() => gateway.checkStatus(any())).thenThrow(StateError('404'));
    final first = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await first.start(request), CallStartAttempt.pending);
    final restarted = CallStartCoordinator(gateway, store, clock: () => 999999);
    expect(await restarted.checkPending(), CallStartAttempt.pending);
    expect(await restarted.start(request), CallStartAttempt.pending);
    verify(() => gateway.checkStatus(permit.callId)).called(1);
    verify(() => gateway.issue()).called(1);
    verify(() => gateway.sendStart(permit, request)).called(1);
    expect(saved, isNotNull);
    verifyNever(() => gateway.requestStop(any()));
  });

  test('再起動後に進行中と確認した場合、復元せず停止を要求し保留を維持する', () async {
    when(
      () => gateway.sendStart(any(), any()),
    ).thenThrow(StateError('socket disconnected'));
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.inProgress);
    final first = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await first.start(request), CallStartAttempt.pending);
    final original = saved;
    final restarted = CallStartCoordinator(gateway, store, clock: () => 999999);
    expect(await restarted.checkPending(), CallStartAttempt.pending);
    expect(await restarted.start(request), CallStartAttempt.pending);
    expect(saved, original);
    verifyInOrder([
      () => gateway.checkStatus(permit.callId),
      () => gateway.requestStop(permit.callId),
    ]);
    verify(() => gateway.issue()).called(1);
    verify(() => gateway.sendStart(permit, request)).called(1);
  });

  test('停止要求が失敗または成功しても保留し、照会で再度停止要求できる', () async {
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.inProgress);
    var stops = 0;
    when(() => gateway.requestStop(any())).thenAnswer((_) async {
      if (stops++ == 0) throw TimeoutException('unknown');
    });
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    final original = saved;
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    expect(saved, original);
    verify(() => gateway.requestStop(permit.callId)).called(2);
    verify(() => gateway.issue()).called(1);
  });

  test('停止要求の応答喪失後に再起動しても同じ通話の停止を再要求する', () async {
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.inProgress);
    var stops = 0;
    when(() => gateway.requestStop(any())).thenAnswer((_) async {
      if (stops++ == 0) throw TimeoutException('unknown');
    });
    final first = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await first.start(request), CallStartAttempt.pending);
    final original = saved;
    expect(await first.checkPending(), CallStartAttempt.pending);
    final restarted = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await restarted.checkPending(), CallStartAttempt.pending);
    expect(await restarted.start(request), CallStartAttempt.pending);
    expect(saved, original);
    verify(() => gateway.requestStop(permit.callId)).called(2);
    verify(() => gateway.issue()).called(1);
  });

  test('同時照会と開始は直列化され停止確認前に新規開始しない', () async {
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.inProgress);
    final stop = Completer<void>();
    when(() => gateway.requestStop(any())).thenAnswer((_) => stop.future);
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    final firstCheck = coordinator.checkPending();
    final secondCheck = coordinator.checkPending();
    final retry = coordinator.start(request);
    await Future<void>.delayed(Duration.zero);
    verify(() => gateway.requestStop(permit.callId)).called(1);
    stop.complete();
    expect(await firstCheck, CallStartAttempt.pending);
    expect(await secondCheck, CallStartAttempt.pending);
    expect(await retry, CallStartAttempt.pending);
    verify(() => gateway.checkStatus(permit.callId)).called(2);
    verify(() => gateway.issue()).called(1);
    verify(() => gateway.sendStart(permit, request)).called(1);
  });

  test('異なるインスタンスの同時照会でも保留中の同じ通話だけに停止を要求する', () async {
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.inProgress);
    final first = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await first.start(request), CallStartAttempt.pending);
    final restarted = CallStartCoordinator(gateway, store, clock: () => 1000);
    final checks = await Future.wait([
      first.checkPending(),
      restarted.checkPending(),
      restarted.start(request),
    ]);
    expect(checks, everyElement(CallStartAttempt.pending));
    verify(() => gateway.requestStop(permit.callId)).called(2);
    verify(() => gateway.issue()).called(1);
    verify(() => gateway.sendStart(permit, request)).called(1);
    expect(saved, isNotNull);
  });

  test('セキュアストレージに保存した保留は新しいインスタンスでも維持する', () async {
    final secureStorage = TestSecureStorage();
    final first = CallStartCoordinator(
      gateway,
      SecurePendingCallStartStore(secureStorage),
      clock: () => 1000,
    );
    expect(await first.start(request), CallStartAttempt.pending);
    final restarted = CallStartCoordinator(
      gateway,
      SecurePendingCallStartStore(secureStorage),
      clock: () => 1000,
    );
    expect(await restarted.start(request), CallStartAttempt.pending);
    verify(() => gateway.issue()).called(1);
    verify(() => gateway.sendStart(permit, request)).called(1);
  });

  test('発行結果不明のとき送信せず、次回は新しい発行を要求できる', () async {
    var count = 0;
    when(() => gateway.issue()).thenAnswer((_) async {
      if (count++ == 0) throw TimeoutException('unknown');
      return permit;
    });
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(
      await coordinator.start(request),
      CallStartAttempt.permitUnavailable,
    );
    expect(saved, isNull);
    verifyNever(() => gateway.sendStart(any(), any()));
    expect(await coordinator.start(request), CallStartAttempt.pending);
    verify(() => gateway.issue()).called(2);
  });

  test('保存が失敗した場合、開始せず保留記録も消さない', () async {
    when(() => store.write(any())).thenAnswer((invocation) async {
      saved = invocation.positionalArguments.single as String;
      throw StateError('write uncertain');
    });
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(
      await coordinator.start(request),
      CallStartAttempt.storageUnavailable,
    );
    expect(saved, isNotNull);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    verifyNever(() => gateway.sendStart(any(), any()));
  });

  test('保存後の再読込が失敗したとき、再起動後も保留して送信しない', () async {
    var reads = 0;
    when(() => store.read()).thenAnswer((_) async {
      if (++reads == 2) throw StateError('storage unavailable');
      return saved;
    });
    final first = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await first.start(request), CallStartAttempt.storageUnavailable);
    expect(saved, isNotNull);
    final restarted = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await restarted.start(request), CallStartAttempt.pending);
    verify(() => gateway.issue()).called(1);
    verifyNever(() => gateway.sendStart(any(), any()));
  });

  test('照会時の保存領域障害を空の保留や停止済みと扱わない', () async {
    saved = jsonEncode({'callId': permit.callId});
    when(() => store.read()).thenThrow(StateError('key unavailable'));
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(
      await coordinator.checkPending(),
      CallStartAttempt.storageUnavailable,
    );
    expect(
      await coordinator.start(request),
      CallStartAttempt.storageUnavailable,
    );
    expect(saved, isNotNull);
    verifyNever(() => gateway.checkStatus(any()));
    verifyNever(() => gateway.issue());
    verifyNever(() => store.clearIfMatches(any()));
  });

  test('破損した保留記録や読み取り障害では新しい通話を起動しない', () async {
    saved = '{';
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    verifyNever(() => gateway.checkStatus(any()));
    verifyNever(() => gateway.issue());
    when(() => store.read()).thenThrow(StateError('unavailable'));
    expect(
      await coordinator.start(request),
      CallStartAttempt.storageUnavailable,
    );
    verifyNever(() => gateway.issue());
  });

  test('通話IDだけ正常な破損記録は停止確認後も解除しない', () async {
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.stoppedAndSettled);
    when(() => store.clearIfMatches(any())).thenAnswer((_) async {
      saved = null;
      return true;
    });
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    for (final fields in [
      <String, Object?>{},
      {'permit': '', 'expiresAtMs': permit.expiresAtMs},
      {'permit': ' ', 'expiresAtMs': permit.expiresAtMs},
      {'permit': 'x' * 8193, 'expiresAtMs': permit.expiresAtMs},
      {'permit': permit.permit, 'expiresAtMs': '200000'},
      {'permit': permit.permit, 'expiresAtMs': 0},
      {'permit': permit.permit, 'expiresAtMs': 9007199254740992},
    ]) {
      saved = jsonEncode({'callId': permit.callId, ...fields});
      final original = saved;
      expect(await coordinator.checkPending(), CallStartAttempt.pending);
      expect(saved, original);
      expect(await coordinator.start(request), CallStartAttempt.pending);
    }
    verifyNever(() => store.clearIfMatches(any()));
    verifyNever(() => gateway.issue());
  });

  test('正常な保存記録は許可の期限切れ後も確認済みなら比較削除できる', () async {
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.neverStarted);
    when(() => store.clearIfMatches(any())).thenAnswer((invocation) async {
      if (saved != invocation.positionalArguments.single) return false;
      saved = null;
      return true;
    });
    final restarted = CallStartCoordinator(gateway, store, clock: () => 999999);
    expect(await restarted.checkPending(), CallStartAttempt.recovered);
    expect(saved, isNull);
  });

  test('複数のコーディネーターの同時開始でも一度だけ送信する', () async {
    final issue = Completer<CallStartPermit>();
    when(() => gateway.issue()).thenAnswer((_) => issue.future);
    final first = CallStartCoordinator(gateway, store, clock: () => 1000);
    final second = CallStartCoordinator(gateway, store, clock: () => 1000);
    final firstResult = first.start(request);
    final secondResult = second.start(request);
    await Future<void>.delayed(Duration.zero);
    issue.complete(permit);
    expect(await firstResult, CallStartAttempt.pending);
    expect(await secondResult, CallStartAttempt.pending);
    verify(() => gateway.issue()).called(1);
    verify(() => gateway.sendStart(permit, request)).called(1);
  });

  test('保留書き込み中にキャンセルしたとき送信せず記録を維持する', () async {
    final written = Completer<void>();
    when(() => store.write(any())).thenAnswer((invocation) async {
      saved = invocation.positionalArguments.single as String;
      await written.future;
    });
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    final result = coordinator.start(request);
    await Future<void>.delayed(Duration.zero);
    coordinator.cancel();
    written.complete();
    expect(await result, CallStartAttempt.pending);
    expect(saved, isNotNull);
    verifyNever(() => gateway.sendStart(any(), any()));
  });

  test('保存中に許可が期限切れになった場合、送信せず保留を維持する', () async {
    var now = 1000;
    when(() => store.write(any())).thenAnswer((invocation) async {
      saved = invocation.positionalArguments.single as String;
      now = permit.expiresAtMs;
    });
    final coordinator = CallStartCoordinator(gateway, store, clock: () => now);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    expect(saved, isNotNull);
    verifyNever(() => gateway.sendStart(any(), any()));
  });

  test('照会結果が不明なら保留を解除しない', () async {
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    final original = saved;
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    expect(saved, original);
    verify(() => gateway.checkStatus(permit.callId)).called(1);
    verify(() => gateway.issue()).called(1);
    verifyNever(() => gateway.requestStop(any()));
  });

  test('封止済み未開始または停止と精算の両確認があり原子的に削除できるときだけ解除する', () async {
    for (final status in [
      CallRecoveryStatus.neverStarted,
      CallRecoveryStatus.stoppedAndSettled,
    ]) {
      saved = null;
      when(() => gateway.checkStatus(any())).thenAnswer((_) async => status);
      when(() => store.clearIfMatches(any())).thenAnswer((invocation) async {
        final expected = invocation.positionalArguments.single as String;
        if (saved != expected) return false;
        saved = null;
        return true;
      });
      final coordinator = CallStartCoordinator(
        gateway,
        store,
        clock: () => 1000,
      );
      expect(await coordinator.start(request), CallStartAttempt.pending);
      expect(await coordinator.checkPending(), CallStartAttempt.recovered);
      expect(saved, isNull);
    }
  });

  test('確認済みでも原子的削除ができないか保存が競合するときは保留する', () async {
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.stoppedAndSettled);
    when(() => store.clearIfMatches(any())).thenAnswer((_) async {
      saved = 'concurrent record';
      return false;
    });

    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    expect(saved, 'concurrent record');
    expect(await coordinator.start(request), CallStartAttempt.pending);
  });

  test('確認後の比較削除が失敗したとき、再起動後も新たに開始しない', () async {
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.stoppedAndSettled);
    when(
      () => store.clearIfMatches(any()),
    ).thenThrow(StateError('storage unavailable'));
    final first = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await first.start(request), CallStartAttempt.pending);
    final original = saved;
    expect(await first.checkPending(), CallStartAttempt.pending);
    final restarted = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await restarted.start(request), CallStartAttempt.pending);
    expect(saved, original);
    verify(() => gateway.issue()).called(1);
    verify(() => gateway.sendStart(permit, request)).called(1);
  });

  test('照会中に保留IDが変われば古い結果で新しい保留を解除しない', () async {
    final status = Completer<CallRecoveryStatus>();
    when(() => gateway.checkStatus(any())).thenAnswer((_) => status.future);
    when(() => store.clearIfMatches(any())).thenAnswer((invocation) async {
      if (saved != invocation.positionalArguments.single) return false;
      saved = null;
      return true;
    });
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    final original = saved;
    final recovery = coordinator.checkPending();
    await Future<void>.delayed(Duration.zero);
    final replacement = jsonEncode({'callId': secondPermit.callId});
    saved = replacement;
    status.complete(CallRecoveryStatus.stoppedAndSettled);
    expect(await recovery, CallStartAttempt.pending);
    expect(saved, replacement);
    verify(() => store.clearIfMatches(original!)).called(1);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    verify(() => gateway.issue()).called(1);
  });

  test('排他なしの照会中に保留IDが変われば古い停止要求を送らない', () async {
    saved = jsonEncode({'callId': permit.callId});
    final status = Completer<CallRecoveryStatus>();
    when(
      () => gateway.checkStatus(permit.callId),
    ).thenAnswer((_) => status.future);
    when(
      () => gateway.checkStatus(secondPermit.callId),
    ).thenAnswer((_) async => CallRecoveryStatus.inProgress);
    final coordinator = implementation.CallStartCoordinator(gateway, store);
    final recovery = coordinator.checkPending();
    await Future<void>.delayed(Duration.zero);
    saved = jsonEncode({'callId': secondPermit.callId});
    status.complete(CallRecoveryStatus.inProgress);
    expect(await recovery, CallStartAttempt.pending);
    verifyNever(() => gateway.requestStop(permit.callId));
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    verify(() => gateway.requestStop(secondPermit.callId)).called(1);
    verifyNever(() => store.clearIfMatches(any()));
  });

  for (final separateInstance in [false, true]) {
    test('解除照会と次の照会の間に開始が並べば新しい保留を照会する（別インスタンス: $separateInstance）', () async {
      var issued = 0;
      when(
        () => gateway.issue(),
      ).thenAnswer((_) async => issued++ == 0 ? permit : secondPermit);
      final status = Completer<CallRecoveryStatus>();
      when(
        () => gateway.checkStatus(permit.callId),
      ).thenAnswer((_) => status.future);
      when(
        () => gateway.checkStatus(secondPermit.callId),
      ).thenAnswer((_) async => CallRecoveryStatus.inProgress);
      when(() => store.clearIfMatches(any())).thenAnswer((invocation) async {
        if (saved != invocation.positionalArguments.single) return false;
        saved = null;
        return true;
      });
      final coordinator = CallStartCoordinator(
        gateway,
        store,
        clock: () => 1000,
      );
      expect(await coordinator.start(request), CallStartAttempt.pending);
      final firstCheck = coordinator.checkPending();
      await Future<void>.delayed(Duration.zero);
      final starter = separateInstance
          ? CallStartCoordinator(gateway, store, clock: () => 1000)
          : coordinator;
      final nextStart = starter.start(request);
      final secondCheck = coordinator.checkPending();
      status.complete(CallRecoveryStatus.stoppedAndSettled);
      expect(await firstCheck, CallStartAttempt.recovered);
      expect(await nextStart, CallStartAttempt.pending);
      expect(await secondCheck, CallStartAttempt.pending);
      verify(() => gateway.checkStatus(secondPermit.callId)).called(1);
      verify(() => gateway.requestStop(secondPermit.callId)).called(1);
      expect(
        (jsonDecode(saved!) as Map<String, Object?>)['callId'],
        secondPermit.callId,
      );
    });
  }

  test('停止証拠と精算証拠の一方しかない場合は保留する', () async {
    final coordinator = CallStartCoordinator(gateway, store, clock: () => 1000);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    for (final status in [
      CallRecoveryStatus.stoppedSettlementPending,
      CallRecoveryStatus.settledStopUnconfirmed,
      CallRecoveryStatus.unknown,
    ]) {
      when(() => gateway.checkStatus(any())).thenAnswer((_) async => status);
      expect(await coordinator.checkPending(), CallStartAttempt.pending);
      expect(saved, isNotNull);
    }
    verifyNever(() => store.clearIfMatches(any()));
  });

  test('既存セキュアストレージは isolate 間の原子的削除を保証せず保留する', () async {
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.neverStarted);
    final storage = TestSecureStorage();
    final coordinator = CallStartCoordinator(
      gateway,
      SecurePendingCallStartStore(storage),
      clock: () => 1000,
    );
    expect(await coordinator.start(request), CallStartAttempt.pending);
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    expect(await coordinator.start(request), CallStartAttempt.pending);
    verify(() => gateway.issue()).called(1);
  });

  test('isolate 間の排他を注入しない場合は開始しない', () async {
    final coordinator = implementation.CallStartCoordinator(
      gateway,
      store,
      clock: () => 1000,
    );
    expect(
      await coordinator.start(request),
      CallStartAttempt.storageUnavailable,
    );
    verifyNever(() => gateway.issue());
    verifyNever(() => gateway.sendStart(any(), any()));
  });

  test('解除照会も同じ排他境界を通り、排他不能なら保留を維持する', () async {
    final lock = _TrackingLock();
    final first = implementation.CallStartCoordinator(
      gateway,
      store,
      lock: lock,
      clock: () => 1000,
    );
    expect(await first.start(request), CallStartAttempt.pending);
    expect(await first.checkPending(), CallStartAttempt.pending);
    expect(lock.entries, 2);
    final pending = saved;
    final failed = implementation.CallStartCoordinator(
      gateway,
      store,
      lock: _FailingLock(),
      clock: () => 1000,
    );
    expect(await failed.checkPending(), CallStartAttempt.storageUnavailable);
    expect(saved, pending);
    verifyNever(() => store.clearIfMatches(any()));
  });

  test('排他が未設定なら停止要求は可能だが完了照会だけで解除しない', () async {
    saved = jsonEncode({'callId': permit.callId});
    final coordinator = implementation.CallStartCoordinator(
      gateway,
      store,
      clock: () => 1000,
    );
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.inProgress);
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    verify(() => gateway.requestStop(permit.callId)).called(1);
    when(
      () => gateway.checkStatus(any()),
    ).thenAnswer((_) async => CallRecoveryStatus.stoppedAndSettled);
    when(() => store.clearIfMatches(any())).thenAnswer((_) async {
      saved = null;
      return true;
    });
    expect(await coordinator.checkPending(), CallStartAttempt.pending);
    expect(saved, isNotNull);
    verifyNever(() => store.clearIfMatches(any()));
  });

  test('排他未設定で保留が空に見えても空であることを確定しない', () async {
    final coordinator = implementation.CallStartCoordinator(gateway, store);
    expect(
      await coordinator.checkPending(),
      CallStartAttempt.storageUnavailable,
    );
    verifyNever(() => gateway.checkStatus(any()));
    verifyNever(() => store.clearIfMatches(any()));
  });

  test('期限切れや5分を超える許可では開始しない', () async {
    for (final expiresAtMs in [1000, 301001]) {
      when(() => gateway.issue()).thenAnswer(
        (_) async => CallStartPermit(
          callId: permit.callId,
          permit: permit.permit,
          expiresAtMs: expiresAtMs,
        ),
      );
      final coordinator = CallStartCoordinator(
        gateway,
        store,
        clock: () => 1000,
      );
      expect(
        await coordinator.start(request),
        CallStartAttempt.permitUnavailable,
      );
    }
    verifyNever(() => store.write(any()));
    verifyNever(() => gateway.sendStart(any(), any()));
  });
}
