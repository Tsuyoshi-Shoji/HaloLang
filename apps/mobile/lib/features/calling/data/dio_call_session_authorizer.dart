import 'package:dio/dio.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';

class DioCallSessionAuthorizer {
  const DioCallSessionAuthorizer(this._dio);

  final Dio _dio;

  Future<String> createCallToken() async {
    try {
      final response = await _dio.post<Map<String, Object?>>(
        '/v1/sessions/call',
        data: '',
        options: Options(
          contentType: Headers.jsonContentType,
          headers: {Headers.acceptHeader: Headers.jsonContentType},
          sendTimeout: const Duration(seconds: 10),
          receiveTimeout: const Duration(seconds: 10),
          validateStatus: (_) => true,
        ),
      );
      final body = response.data;
      final token = body?['accessToken'];
      final scopes = body?['scopes'];
      final expiresAtValue = body?['expiresAt'];
      final expiresAt = expiresAtValue is String
          ? DateTime.tryParse(expiresAtValue)?.toUtc()
          : null;
      if (response.statusCode != 201 ||
          body?['tokenType'] != 'Bearer' ||
          token is! String ||
          token.isEmpty ||
          expiresAt == null ||
          !expiresAt.isAfter(
            DateTime.now().toUtc().add(const Duration(seconds: 30)),
          ) ||
          scopes is! List<Object?> ||
          !scopes.contains('call:connect')) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.notAuthorized,
        );
      }
      return token;
    } on DioException {
      throw const RealtimeCallException(RealtimeCallFailureKind.unavailable);
    }
  }
}
