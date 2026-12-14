import 'package:dio/dio.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';

/// API 要求に端末アクセストークンを付ける Interceptor。
///
/// 401 `UNAUTHENTICATED` を受けたときだけ、トークンを破棄して1回だけ再取得・再送する。
class DeviceTokenInterceptor extends Interceptor {
  DeviceTokenInterceptor(this._tokens, this._dio);

  static const _tokenKey = 'halolang.deviceToken';
  static const _retriedKey = 'halolang.deviceTokenRetried';

  final AccessTokenProvider _tokens;
  final Dio _dio;

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    try {
      final token = await _tokens.accessToken();
      options.headers['Authorization'] = 'Bearer $token';
      options.extra[_tokenKey] = token;
      handler.next(options);
    } on DeviceTokenException catch (error) {
      handler.reject(
        DioException(
          requestOptions: options,
          error: error,
          type: DioExceptionType.unknown,
        ),
      );
    }
  }

  @override
  Future<void> onResponse(
    Response<dynamic> response,
    ResponseInterceptorHandler handler,
  ) async {
    if (!_shouldRetry(response)) return handler.next(response);
    try {
      handler.resolve(await _retry(response.requestOptions));
    } on DioException catch (error) {
      handler.reject(error);
    }
  }

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final response = err.response;
    if (response == null || !_shouldRetry(response)) return handler.next(err);
    try {
      handler.resolve(await _retry(err.requestOptions));
    } on DioException catch (error) {
      handler.next(error);
    }
  }

  bool _shouldRetry(Response<dynamic> response) {
    if (response.statusCode != 401) return false;
    final options = response.requestOptions;
    if (options.extra[_tokenKey] case final String token) {
      _tokens.invalidate(token);
    }
    if (options.extra[_retriedKey] == true) return false;
    return switch (response.data) {
      {'error': {'code': 'UNAUTHENTICATED'}} => true,
      _ => false,
    };
  }

  Future<Response<dynamic>> _retry(RequestOptions options) {
    options.extra[_retriedKey] = true;
    options.headers.remove('Authorization');
    return _dio.fetch<dynamic>(options);
  }
}
