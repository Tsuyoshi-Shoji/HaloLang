import 'package:dio/dio.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';

/// 端末認証の後に登録し、401 による再取得時にも送信直前の同意を確認する。
class FeedbackConsentInterceptor extends Interceptor {
  FeedbackConsentInterceptor(this._gate);

  final ExternalAiSendGate _gate;

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    // 通話の停止・精算など、同意撤回後にも必要な要求を妨げない。
    if (!options.path.startsWith('/v1/feedback/')) {
      return handler.next(options);
    }
    bool allowed;
    try {
      allowed = await _gate.allowsExternalSend();
    } on Object {
      allowed = false;
    }
    if (!allowed) {
      return handler.reject(
        DioException(requestOptions: options, type: DioExceptionType.cancel),
      );
    }
    handler.next(options);
  }
}
