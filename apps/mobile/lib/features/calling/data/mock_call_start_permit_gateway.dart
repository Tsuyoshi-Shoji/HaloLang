import 'package:halolang/features/calling/data/mock_explicit_turn_call_client.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';

/// 注入された模擬照会とローカル模擬通話を結ぶ。本番 API ではない。
class MockCallStartPermitGateway implements CallStartPermitGateway {
  const MockCallStartPermitGateway({
    required this.client,
    required this.issuePermit,
    required this.lookup,
    required this.stop,
  });

  final MockExplicitTurnCallClient client;
  final Future<CallStartPermit> Function() issuePermit;
  final Future<CallRecoveryStatus> Function(String callId) lookup;
  final Future<void> Function(String callId) stop;

  @override
  Future<CallStartPermit> issue() => issuePermit();

  @override
  Future<void> sendStart(CallStartPermit permit, RealtimeCallRequest request) =>
      client.connectWithPermit(permit, request);

  @override
  Future<CallRecoveryStatus> checkStatus(String callId) => lookup(callId);

  @override
  Future<void> requestStop(String callId) => stop(callId);
}
