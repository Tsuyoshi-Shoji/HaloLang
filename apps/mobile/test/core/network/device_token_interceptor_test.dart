import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/network/device_token_interceptor.dart';

class _Tokens implements AccessTokenProvider {
  int issued = 0;
  final invalidated = <String>[];
  String? _current;

  @override
  Future<String> accessToken() async => _current ??= 'token-${++issued}';

  @override
  void invalidate(String token) {
    invalidated.add(token);
    if (_current == token) _current = null;
  }
}

class _Adapter implements HttpClientAdapter {
  _Adapter(this.responses);

  final List<(int, String?)> responses;
  final authorizations = <Object?>[];

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final (status, code) = responses[authorizations.length];
    authorizations.add(options.headers['Authorization']);
    return ResponseBody.fromString(
      jsonEncode({
        if (code != null) 'error': {'code': code},
      }),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }
}

void main() {
  (Dio, _Tokens) create(_Adapter adapter) {
    final tokens = _Tokens();
    final dio = Dio(
      BaseOptions(
        baseUrl: 'https://api.example.test',
        validateStatus: (_) => true,
      ),
    )..httpClientAdapter = adapter;
    dio.interceptors.add(DeviceTokenInterceptor(tokens, dio));
    return (dio, tokens);
  }

  test('Bearer トークンを付け、401 UNAUTHENTICATED なら1回だけ再取得して再送する', () async {
    final adapter = _Adapter([(401, 'UNAUTHENTICATED'), (200, null)]);
    final (dio, tokens) = create(adapter);

    final response = await dio.get<Object?>('/v1/resource');

    expect(response.statusCode, 200);
    expect(adapter.authorizations, ['Bearer token-1', 'Bearer token-2']);
    expect(tokens.invalidated, ['token-1']);
  });

  test('再送後も 401 なら、それ以上は再送しない', () async {
    final adapter = _Adapter([
      (401, 'UNAUTHENTICATED'),
      (401, 'UNAUTHENTICATED'),
      (200, null),
    ]);
    final (dio, tokens) = create(adapter);

    final response = await dio.get<Object?>('/v1/resource');

    expect(response.statusCode, 401);
    expect(adapter.authorizations, hasLength(2));
    expect(tokens.invalidated, ['token-1', 'token-2']);
  });

  test('UNAUTHENTICATED 以外の 401 は再送しない', () async {
    final adapter = _Adapter([(401, 'ATTESTATION_REQUIRED'), (200, null)]);
    final (dio, _) = create(adapter);

    final response = await dio.get<Object?>('/v1/resource');

    expect(response.statusCode, 401);
    expect(adapter.authorizations, hasLength(1));
  });
}
