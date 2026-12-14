import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:dio/io.dart';
import 'package:flutter/foundation.dart';

void configureLocalApiTls(Dio dio, String certificateBase64) {
  if (!kDebugMode || certificateBase64.isEmpty) return;

  final uri = Uri.tryParse(dio.options.baseUrl);
  if (uri == null ||
      uri.scheme != 'https' ||
      !const {'localhost', '127.0.0.1', '10.0.2.2'}.contains(uri.host) ||
      uri.userInfo.isNotEmpty ||
      uri.query.isNotEmpty ||
      uri.fragment.isNotEmpty) {
    throw ArgumentError('Local API CA requires an HTTPS localhost URL.');
  }

  final bytes = base64.decode(certificateBase64);
  final certificate = base64.encode(bytes);
  final pem =
      '-----BEGIN CERTIFICATE-----\n$certificate\n'
      '-----END CERTIFICATE-----\n';
  final context = SecurityContext(withTrustedRoots: false)
    ..setTrustedCertificatesBytes(Platform.isIOS ? bytes : utf8.encode(pem));
  dio.options.followRedirects = false;
  dio.httpClientAdapter = IOHttpClientAdapter(
    createHttpClient: () => HttpClient(context: context),
  );
}
