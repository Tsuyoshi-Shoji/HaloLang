import 'package:halolang/features/calling/domain/realtime_call_client.dart';

class CallStartPermit {
  const CallStartPermit({
    required this.callId,
    required this.permit,
    required this.expiresAtMs,
  });

  final String callId;
  final String permit;
  final int expiresAtMs;

  static CallStartPermit? fromJson(Object? value) {
    if (value is! Map<String, Object?> ||
        value['callId'] is! String ||
        value['permit'] is! String ||
        value['expiresAtMs'] is! int) {
      return null;
    }
    return CallStartPermit(
      callId: value['callId'] as String,
      permit: value['permit'] as String,
      expiresAtMs: value['expiresAtMs'] as int,
    );
  }
}

abstract interface class CallStartPermitGateway {
  Future<CallStartPermit> issue();

  Future<void> sendStart(CallStartPermit permit, RealtimeCallRequest request);

  Future<CallRecoveryStatus> checkStatus(String callId);

  /// 同じ端末・通話への再送をサーバー側で冪等に扱う。
  Future<void> requestStop(String callId);
}

/// 認証済みサーバーの照会結果。終了通知や通信断から生成しない。
/// neverStarted は遅延開始も拒否する封止済みの場合に限る。
/// stoppedAndSettled は上流停止と精算の独立した確認が必要。
enum CallRecoveryStatus {
  inProgress,
  neverStarted,
  stoppedSettlementPending,
  settledStopUnconfirmed,
  stoppedAndSettled,
  unknown,
}

abstract interface class PendingCallStartStore {
  Future<String?> read();

  Future<void> write(String value);

  /// 別 isolate を含む原子的な比較削除ができない場合は false を返す。
  Future<bool> clearIfMatches(String value);
}

/// 旧保留の移行を伴う解除には、排他と認証済みの終端状態を要求する。
abstract interface class MigratingPendingCallStartStore
    implements PendingCallStartStore {
  Future<bool> clearAfterRecovery(
    String value,
    CallRecoveryStatus status,
    PendingCallStartLock lock,
  );
}

/// 別 isolate やプロセスを含めて操作全体を排他する。
abstract interface class PendingCallStartLock {
  Future<T> runExclusive<T>(Future<T> Function() operation);
}

enum CallStartAttempt {
  pending,
  cancelled,
  permitUnavailable,
  storageUnavailable,
  recovered,
}
