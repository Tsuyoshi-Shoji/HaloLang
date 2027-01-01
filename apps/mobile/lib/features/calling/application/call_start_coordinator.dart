import 'dart:async';
import 'dart:convert';

import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';

/// 同一 isolate の呼び出しを直列化する。複数 isolate 間の排他は提供しない。
class CallStartCoordinator {
  CallStartCoordinator(
    this._gateway,
    this._store, {
    this.lock,
    int Function()? clock,
  }) : _clock = clock ?? _now;

  final CallStartPermitGateway _gateway;
  final PendingCallStartStore _store;
  final PendingCallStartLock? lock;
  final int Function() _clock;
  int _generation = 0;

  static Future<void> _tail = Future<void>.value();
  static final _callId = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    caseSensitive: false,
  );
  static const _maxPermitLength = 8192;
  static const _maxSafeInteger = 9007199254740991;
  static const _permitLifetimeMs = 5 * 60 * 1000;

  static int _now() => DateTime.now().toUtc().millisecondsSinceEpoch;

  void cancel() {
    _generation++;
  }

  Future<CallStartAttempt> start(RealtimeCallRequest request) {
    final generation = _generation;
    return _serialized(() async {
      final lock = this.lock;
      if (lock == null) return CallStartAttempt.storageUnavailable;
      try {
        return await lock.runExclusive(() => _startLocked(request, generation));
      } on Object {
        return CallStartAttempt.storageUnavailable;
      }
    });
  }

  Future<CallStartAttempt> _startLocked(
    RealtimeCallRequest request,
    int generation,
  ) async {
    try {
      if (await _store.read() != null) return CallStartAttempt.pending;
    } on Object {
      return CallStartAttempt.storageUnavailable;
    }
    if (generation != _generation) return CallStartAttempt.cancelled;

    final CallStartPermit permit;
    try {
      permit = await _gateway.issue();
    } on Object {
      return CallStartAttempt.permitUnavailable;
    }
    if (generation != _generation) return CallStartAttempt.cancelled;
    if (!_validPermit(permit)) return CallStartAttempt.permitUnavailable;

    final record = jsonEncode({
      'callId': permit.callId,
      'permit': permit.permit,
      'expiresAtMs': permit.expiresAtMs,
    });
    try {
      await _store.write(record);
      if (await _store.read() != record) {
        return CallStartAttempt.storageUnavailable;
      }
    } on Object {
      return CallStartAttempt.storageUnavailable;
    }
    if (generation != _generation || !_validPermit(permit)) {
      return CallStartAttempt.pending;
    }

    try {
      await _gateway.sendStart(permit, request);
    } on Object {
      // 結果不明でも保留を維持する。
    }
    return CallStartAttempt.pending;
  }

  /// 通信断・再起動など、開始結果が不明な通話の回復時だけ呼ぶ。
  Future<CallStartAttempt> checkPending() {
    return _serialized(() async {
      try {
        final lock = this.lock;
        if (lock == null) return await _checkPending(allowClear: false);
        return await lock.runExclusive(() => _checkPending(allowClear: true));
      } on Object {
        return CallStartAttempt.storageUnavailable;
      }
    });
  }

  Future<CallStartAttempt> _checkPending({required bool allowClear}) async {
    final record = await _store.read();
    if (record == null) {
      return allowClear
          ? CallStartAttempt.cancelled
          : CallStartAttempt.storageUnavailable;
    }
    final callId = _readCallId(record);
    if (callId == null) return CallStartAttempt.pending;
    try {
      final status = await _gateway.checkStatus(callId);
      if (status == CallRecoveryStatus.inProgress) {
        if (await _store.read() != record) return CallStartAttempt.pending;
        await _gateway.requestStop(callId);
      } else if (allowClear &&
          _validStoredRecord(record) &&
          (status == CallRecoveryStatus.neverStarted ||
              status == CallRecoveryStatus.stoppedAndSettled) &&
          await _clearRecovered(record, status)) {
        return CallStartAttempt.recovered;
      }
    } on Object {
      // 照会・停止要求・削除が不明でも保留を維持する。
    }
    return CallStartAttempt.pending;
  }

  Future<bool> _clearRecovered(String record, CallRecoveryStatus status) {
    final store = _store;
    final held = lock;
    if (store is MigratingPendingCallStartStore && held != null) {
      return store.clearAfterRecovery(record, status, held);
    }
    return store.clearIfMatches(record);
  }

  bool _validPermit(CallStartPermit value) {
    final now = _clock();
    return _callId.hasMatch(value.callId) &&
        value.permit.trim().isNotEmpty &&
        value.permit.length <= _maxPermitLength &&
        now >= 0 &&
        now <= _maxSafeInteger &&
        value.expiresAtMs > now &&
        value.expiresAtMs <= _maxSafeInteger &&
        value.expiresAtMs - now <= _permitLifetimeMs;
  }

  String? _readCallId(String record) {
    try {
      final decoded = jsonDecode(record);
      if (decoded is Map<String, Object?> &&
          decoded['callId'] is String &&
          _callId.hasMatch(decoded['callId'] as String)) {
        return decoded['callId'] as String;
      }
    } on FormatException {
      return null;
    }
    return null;
  }

  bool _validStoredRecord(String record) {
    try {
      final permit = CallStartPermit.fromJson(jsonDecode(record));
      return permit != null &&
          _callId.hasMatch(permit.callId) &&
          permit.permit.trim().isNotEmpty &&
          permit.permit.length <= _maxPermitLength &&
          permit.expiresAtMs > 0 &&
          permit.expiresAtMs <= _maxSafeInteger;
    } on FormatException {
      return false;
    }
  }

  Future<T> _serialized<T>(Future<T> Function() operation) {
    final previous = _tail;
    final completed = Completer<void>();
    _tail = completed.future;
    return () async {
      await previous;
      try {
        return await operation();
      } finally {
        completed.complete();
      }
    }();
  }
}
