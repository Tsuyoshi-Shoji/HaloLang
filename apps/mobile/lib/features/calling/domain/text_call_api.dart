import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';

abstract interface class TextCallApi {
  Future<DateTime> start({
    required String callId,
    required String conversationId,
    required RealtimeCallRequest settings,
  });

  Stream<ChatGenerationEvent> generate({
    required String callId,
    required ChatGenerationRequest request,
  });

  Future<void> cancel({required String callId, required String requestId});

  Future<void> end(String callId);
}
