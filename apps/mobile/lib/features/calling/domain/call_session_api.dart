import 'package:halolang/features/calling/domain/realtime_call_client.dart';

enum CallSessionEndReason { user, moderation, limit, provider, unknown }

final class CallSession {
  const CallSession({
    required this.id,
    required this.answerSdp,
    required this.expiresAt,
  });

  final String id;
  final String answerSdp;
  final DateTime expiresAt;
}

final class CallSessionStatus {
  const CallSessionStatus({required this.isEnded, required this.endReason});

  final bool isEnded;
  final CallSessionEndReason endReason;
}

abstract interface class CallSessionApi {
  Future<CallSession> create({
    required RealtimeCallRequest request,
    required String offerSdp,
  });

  Future<CallSessionStatus> getStatus(String sessionId);

  Future<void> end(String sessionId);
}
