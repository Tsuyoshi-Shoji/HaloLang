import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';

/// 外部 AI へ送る実クライアントを包み、現行版の一括同意がない送信を拒否する。
///
/// 判定は購読のたびに行い、同意の読込失敗・拒否・旧版のみの回答は
/// [ChatFailureKind.externalAiConsentRequired] として送信前に失敗させる。
class ExternalAiConsentGatedChatClient implements AiChatClient {
  const ExternalAiConsentGatedChatClient(this._delegate, this._gate);

  final AiChatClient _delegate;
  final ExternalAiSendGate _gate;

  @override
  Stream<ChatGenerationEvent> generateResponse(
    ChatGenerationRequest request,
  ) async* {
    var allowed = false;
    try {
      allowed = await _gate.allowsExternalSend();
    } on Object {
      allowed = false;
    }
    if (!allowed) {
      throw const ChatApiException(ChatFailureKind.externalAiConsentRequired);
    }
    yield* _delegate.generateResponse(request);
  }
}
