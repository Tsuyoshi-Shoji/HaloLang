import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

void configureLocalApiTls(Dio dio, String certificateBase64) {
  if (kDebugMode && certificateBase64.isNotEmpty) {
    throw UnsupportedError('Local API CA is not supported on this platform.');
  }
}
