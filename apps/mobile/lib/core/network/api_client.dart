import 'package:dio/dio.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';

/// 遶ｯ譛ｫ繝医・繧ｯ繝ｳ縺ｧ隱崎ｨｼ縺ｧ縺阪↑縺九▲縺溘％縺ｨ繧定｡ｨ縺吶・
enum ApiAuthFailure implements Exception {
  /// 繝医・繧ｯ繝ｳ繧貞叙蠕励〒縺阪↑縺・ｼ磯壻ｿ｡螟ｱ謨励・逵滓ｭ｣諤ｧ遒ｺ隱阪・螟ｱ謨励・譛ｪ蟇ｾ蠢懃ｫｯ譛ｫ縺ｪ縺ｩ・峨・
  unavailable,

  /// 蜀榊叙蠕励＠縺溘ヨ繝ｼ繧ｯ繝ｳ縺ｧ繧ゅし繝ｼ繝舌・縺ｫ諡貞凄縺輔ｌ縺溘・
  expired,
}

/// 隱崎ｨｼ莉倥″ JSON API 繧ｯ繝ｩ繧､繧｢繝ｳ繝医・
///
/// `dio` 縺ｫ縺ｯ `DeviceTokenInterceptor` 繧定ｨｭ螳壹＠縺ｦ縺翫￥縺薙→・・I 縺ｧ險ｭ螳壹☆繧具ｼ峨・
/// HTTP 繧ｨ繝ｩ繝ｼ縺ｯ萓句､悶↓縺帙★ [Response] 縺ｧ霑斐☆縲・
class ApiClient {
  const ApiClient(this._dio);

  final Dio _dio;

  Future<Response<Object?>> request(
    String method,
    String path, {
    Map<String, String>? query,
    Object? data,
    String? idempotencyKey,
  }) async {
    try {
      final response = await _dio.request<Object?>(
        path,
        data: data,
        queryParameters: query,
        options: Options(
          method: method,
          headers: {'Idempotency-Key': ?idempotencyKey},
          contentType: Headers.jsonContentType,
          followRedirects: false,
          sendTimeout: const Duration(seconds: 10),
          receiveTimeout: const Duration(seconds: 65),
          validateStatus: (_) => true,
        ),
      );
      if (response.statusCode == 401) throw ApiAuthFailure.expired;
      return response;
    } on DioException catch (error) {
      if (error.error is DeviceTokenException) throw ApiAuthFailure.unavailable;
      rethrow;
    }
  }
}
