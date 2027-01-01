part of 'web_socket_realtime_call_client.dart';

/// 配布候補専用。承認された環境だけで、検証専用のAPI・鍵・排他を注入する。
/// 起動時や通信断の後は recoverPending で確定した停止・精算を照合する。
final class ClosedTestCallClient extends WebSocketRealtimeCallClient {
  ClosedTestCallClient({
    required Uri endpoint,
    required ApiClient api,
    required super.authorizer,
    required PendingCallStartStore store,
    required PendingCallStartLock lock,
    required this._canStart,
    required this._canContinue,
    WebSocketChannel Function(Uri, {required String localCaBase64})?
    socketConnector,
  }) : super._(
         endpoint: endpoint,
         localCaBase64: '',
         socketConnector: socketConnector ?? connectRealtimeSocket,
       ) {
    if ((endpoint.hasPort && endpoint.port != 443) ||
        endpoint.path != '/v1/calls/qwen' ||
        !RegExp(
          r'^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$',
        ).hasMatch(endpoint.host) ||
        endpoint.host.endsWith('.localhost') ||
        endpoint.host.endsWith('.local')) {
      throw ArgumentError('配布用WSSの接続設定を確認してください。');
    }
    _gateway = _DistributionGateway(api, _sendStart);
    _coordinator = CallStartCoordinator(_gateway, store, lock: lock);
  }

  final Future<bool> Function() _canStart;
  final bool Function() _canContinue;
  late final CallStartCoordinator _coordinator;
  late final _DistributionGateway _gateway;
  bool _busy = false;
  int _generation = 0;
  bool _started = false;
  RealtimeCallException? _failure;

  void consentRevoked() {
    _generation++;
    _coordinator.cancel();
    if (_connected != null && !_isClosing) {
      _fail(RealtimeCallFailureKind.notAuthorized);
    }
  }

  Future<bool> _checkStartPermission() async {
    try {
      return await _canStart() && _canContinue();
    } on Object {
      return false;
    }
  }

  @override
  bool _allowExchange() {
    try {
      if (_canContinue()) return true;
    } on Object {
      // 同意・利用権が確認できないときも送受信を止める。
    }
    _fail(RealtimeCallFailureKind.notAuthorized);
    return false;
  }

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    if (_busy || _connected != null || _closeOperation != null) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    final generation = _generation;
    _busy = true;
    _started = false;
    _failure = null;
    _gateway.failure = null;
    try {
      // 起動時の回復だけでは、同じプロセス内で終了した通話が保留のまま残る。
      // 次の明示的な開始時に照会し、停止・精算または未開始が確定するまで新規発行しない。
      final recovery = await _coordinator.checkPending();
      if (recovery == CallStartAttempt.pending) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.stopUnconfirmed,
        );
      }
      if (recovery != CallStartAttempt.recovered &&
          recovery != CallStartAttempt.cancelled) {
        throw const RealtimeCallException(RealtimeCallFailureKind.unavailable);
      }
      if (generation != _generation ||
          !await _checkStartPermission() ||
          generation != _generation) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.notAuthorized,
        );
      }
      final result = await _coordinator.start(request);
      if (generation != _generation) {
        throw const RealtimeCallException(RealtimeCallFailureKind.connection);
      }
      if (_started) {
        // 接続通知の後、排他解除までの間に停止や障害が届く場合もある。
        if (result == CallStartAttempt.pending &&
            _isConnected &&
            !_isClosing &&
            !_terminalFailure &&
            _allowExchange()) {
          return;
        }
        // 排他解除失敗でも接続を残さず、保留は次の照会まで維持する。
        final failure =
            _connectionFailure ?? RealtimeCallFailureKind.unavailable;
        await super.close();
        throw RealtimeCallException(failure);
      }
      throw _failure ??
          _gateway.failure ??
          RealtimeCallException(
            result == CallStartAttempt.pending
                ? RealtimeCallFailureKind.stopUnconfirmed
                : RealtimeCallFailureKind.unavailable,
          );
    } finally {
      _busy = false;
    }
  }

  Future<void> _sendStart(
    CallStartPermit permit,
    RealtimeCallRequest request,
  ) async {
    try {
      await _connect(request, permit: permit, canStart: _checkStartPermission);
      _started = true;
    } on RealtimeCallException catch (error) {
      // 調停側は送信結果が不明な場合も保留を維持する。表示用の理由だけを残す。
      _failure = error;
      rethrow;
    }
  }

  @override
  Future<void> close() {
    _generation++;
    _coordinator.cancel();
    return super.close();
  }

  Future<CallStartAttempt> recoverPending() async {
    if (_busy || _connected != null || _closeOperation != null) {
      return CallStartAttempt.pending;
    }
    _busy = true;
    try {
      return await _coordinator.checkPending();
    } finally {
      _busy = false;
    }
  }
}

final class _DistributionGateway implements CallStartPermitGateway {
  _DistributionGateway(this._api, this._sendStart);

  final ApiClient _api;
  final Future<void> Function(CallStartPermit, RealtimeCallRequest) _sendStart;
  RealtimeCallException? failure;

  @override
  Future<CallStartPermit> issue() async {
    try {
      final response = await _api.request(
        'POST',
        '/v1/calls/start-permits',
        data: const {},
      );
      if (response.statusCode == 200) {
        if (response.data case {
          'callId': final String id,
          'startPermit': final String permit,
          'expiresAtMs': final int expires,
        }) {
          return CallStartPermit(
            callId: id,
            permit: permit,
            expiresAtMs: expires,
          );
        }
        throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
      }
      throw RealtimeCallException(switch (response.data) {
        {'error': {'code': 'FEATURE_PAUSED'}} =>
          RealtimeCallFailureKind.featurePaused,
        {'error': {'code': 'CALL_MONTHLY_COST_LIMIT'}} =>
          RealtimeCallFailureKind.monthlyCostLimit,
        {'error': {'code': 'CALL_CAPACITY'}} =>
          RealtimeCallFailureKind.callCapacity,
        _ when response.statusCode == 403 =>
          RealtimeCallFailureKind.notAuthorized,
        _ when response.statusCode == 429 =>
          RealtimeCallFailureKind.rateLimited,
        _ => RealtimeCallFailureKind.unavailable,
      });
    } on ApiAuthFailure catch (error) {
      failure = RealtimeCallException(
        error == ApiAuthFailure.expired
            ? RealtimeCallFailureKind.sessionExpired
            : RealtimeCallFailureKind.unavailable,
      );
      rethrow;
    } on RealtimeCallException catch (error) {
      failure = error;
      rethrow;
    }
  }

  @override
  Future<void> sendStart(CallStartPermit permit, RealtimeCallRequest request) =>
      _sendStart(permit, request);

  @override
  Future<CallRecoveryStatus> checkStatus(String callId) async {
    final response = await _api.request('GET', '/v1/calls/$callId/status');
    if (response.statusCode != 200) return CallRecoveryStatus.unknown;
    if (response.data case {'status': final String status}) {
      return CallRecoveryStatus.values.firstWhere(
        (value) => value.name == status,
        orElse: () => CallRecoveryStatus.unknown,
      );
    }
    return CallRecoveryStatus.unknown;
  }

  @override
  Future<void> requestStop(String callId) async {
    await _api.request('POST', '/v1/calls/$callId/stop', data: const {});
  }
}
