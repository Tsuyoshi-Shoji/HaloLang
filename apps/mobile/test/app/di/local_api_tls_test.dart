import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/di/local_api_tls.dart';

void main() {
  test('開発用 CA が未指定のとき、既存の通信設定を維持する', () {
    final dio = Dio(BaseOptions(baseUrl: 'https://localhost:8443'));
    final adapter = dio.httpClientAdapter;

    configureLocalApiTls(dio, '');

    expect(dio.httpClientAdapter, same(adapter));
    expect(dio.options.followRedirects, isTrue);
  });

  test('開発用 CA を localhost 以外に指定したとき、拒否する', () {
    for (final url in [
      'http://localhost:8443',
      'https://example.com',
      'https://localhost.example.com',
      'https://user@localhost:8443',
      'https://localhost:8443?target=example.com',
    ]) {
      final dio = Dio(BaseOptions(baseUrl: url));

      expect(() => configureLocalApiTls(dio, 'YQ=='), throwsArgumentError);
    }
  });

  test('不正な開発用 CA を指定したとき、拒否する', () {
    final dio = Dio(BaseOptions(baseUrl: 'https://localhost:8443'));

    expect(
      () => configureLocalApiTls(dio, 'not base64!'),
      throwsFormatException,
    );
  });
}
