import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';

/// 端末アクセストークンでチャット API を認可する。
class DeviceTokenChatAuthorizer implements ChatRequestAuthorizer {
  const DeviceTokenChatAuthorizer(this._tokens);

  final AccessTokenProvider _tokens;

  @override
  Future<ChatAuthorization> authorize({
    required ChatCancellationSignal cancellation,
  }) async {
    if (cancellation.isCancelled) {
      throw const ChatApiException(ChatFailureKind.interrupted);
    }
    final String token;
    try {
      token = await _tokens.accessToken();
    } on DeviceTokenException catch (error) {
      throw ChatApiException(switch (error.failure) {
        DeviceTokenFailure.rateLimited => ChatFailureKind.rateLimited,
        DeviceTokenFailure.unsupported => ChatFailureKind.featureUnavailable,
        DeviceTokenFailure.unavailable => ChatFailureKind.network,
      });
    }
    if (cancellation.isCancelled) {
      throw const ChatApiException(ChatFailureKind.interrupted);
    }
    return ChatAuthorization(accessToken: token);
  }
}
