import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/device/data/device_token_client.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/device/domain/device_identity.dart';

const _deviceId = '8b0c1d52-4c1e-4f3a-9a2b-1c2d3e4f5a6b';
const _challenge = 'challenge_value_0123456789';

class _Identity implements DeviceIdentity {
  @override
  Future<String> loadDeviceId() async => _deviceId;
}

class _Attestation implements DeviceAttestation {
  final hashes = <List<int>>[];
  int accepted = 0;
  int resets = 0;

  @override
  DevicePlatform get platform => DevicePlatform.ios;

  @override
  Future<Map<String, String>> createProof(List<int> clientDataHash) async {
    hashes.add(clientDataHash);
    return {'attestation': resets == 0 ? 'assertion' : 'attestation'};
  }

  @override
  Future<void> onAccepted() async => accepted++;

  @override
  Future<bool> resetAfterAttestationRequired() async {
    resets++;
    return true;
  }
}

/// `/v1/device/tokens` への応答を順番に返すアダプター。
class _ServerAdapter implements HttpClientAdapter {
  _ServerAdapter(this.tokenResponses);

  final List<(int, Map<String, Object?>)> tokenResponses;
  final tokenBodies = <Map<String, Object?>>[];
  int challenges = 0;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final body =
        jsonDecode(await utf8.decoder.bind(requestStream!).join())
            as Map<String, Object?>;
    final (status, data) = switch (options.path) {
      '/v1/device/challenges' => (
        200,
        <String, Object?>{'challenge': _challenge, 'expiresAt': 'unused'},
      ),
      '/v1/device/tokens' => tokenResponses[tokenBodies.length],
      _ => (404, <String, Object?>{}),
    };
    if (options.path == '/v1/device/challenges') challenges++;
    if (options.path == '/v1/device/tokens') tokenBodies.add(body);
    return ResponseBody.fromString(
      jsonEncode(data),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }
}

(int, Map<String, Object?>) _token(String token, DateTime expiresAt) => (
  200,
  {'accessToken': token, 'expiresAt': expiresAt.toUtc().toIso8601String()},
);

void main() {
  final start = DateTime.utc(2026, 1, 1, 12);
  late DateTime now;
  late _Attestation attestation;

  setUp(() {
    now = start;
    attestation = _Attestation();
  });

  DeviceTokenClient client(_ServerAdapter adapter) => DeviceTokenClient(
    dio: Dio(BaseOptions(baseUrl: 'https://api.example.test'))
      ..httpClientAdapter = adapter,
    identity: _Identity(),
    attestation: attestation,
    clock: () => now,
  );

  test('チャレンジと端末 ID のハッシュに対する証明でトークンを取得し、期限内は再利用する', () async {
    final adapter = _ServerAdapter([
      _token('token-1', start.add(const Duration(minutes: 15))),
    ]);
    final tokens = client(adapter);

    expect(await tokens.accessToken(), 'token-1');
    now = start.add(const Duration(minutes: 13, seconds: 59));
    expect(await tokens.accessToken(), 'token-1');

    expect(adapter.challenges, 1);
    expect(adapter.tokenBodies.single, {
      'attestation': 'assertion',
      'deviceId': _deviceId,
      'challenge': _challenge,
      'platform': 'ios',
    });
    expect(
      attestation.hashes.single,
      sha256.convert(utf8.encode('$_challenge.$_deviceId')).bytes,
    );
    expect(attestation.accepted, 1);
  });

  test('有効期限の60秒前になったら新しいトークンを取得する', () async {
    final adapter = _ServerAdapter([
      _token('token-1', start.add(const Duration(minutes: 15))),
      _token('token-2', start.add(const Duration(minutes: 30))),
    ]);
    final tokens = client(adapter);
    await tokens.accessToken();

    now = start.add(const Duration(minutes: 14));
    expect(await tokens.accessToken(), 'token-2');
    expect(adapter.challenges, 2);
  });

  test('同時の取得要求は1回の発行にまとめる', () async {
    final adapter = _ServerAdapter([
      _token('token-1', start.add(const Duration(minutes: 15))),
    ]);
    final tokens = client(adapter);

    final results = await Future.wait([
      tokens.accessToken(),
      tokens.accessToken(),
    ]);
    expect(results, ['token-1', 'token-1']);
    expect(adapter.tokenBodies, hasLength(1));
  });

  test('無効化したトークンは使わず、再取得する', () async {
    final adapter = _ServerAdapter([
      _token('token-1', start.add(const Duration(minutes: 15))),
      _token('token-2', start.add(const Duration(minutes: 15))),
    ]);
    final tokens = client(adapter);
    await tokens.accessToken();

    tokens.invalidate('other-token');
    expect(await tokens.accessToken(), 'token-1');
    tokens.invalidate('token-1');
    expect(await tokens.accessToken(), 'token-2');
  });

  test('401 ATTESTATION_REQUIRED なら鍵を作り直して1回だけ attestation からやり直す', () async {
    const attestationRequired = (
      401,
      <String, Object?>{
        'error': {'code': 'ATTESTATION_REQUIRED'},
      },
    );
    final adapter = _ServerAdapter([
      attestationRequired,
      _token('token-1', start.add(const Duration(minutes: 15))),
    ]);
    final tokens = client(adapter);

    expect(await tokens.accessToken(), 'token-1');
    expect(attestation.resets, 1);
    expect(adapter.challenges, 2);
    expect(adapter.tokenBodies.last['attestation'], 'attestation');
  });

  test('ATTESTATION_REQUIRED が続く場合は失敗にする', () async {
    const attestationRequired = (
      401,
      <String, Object?>{
        'error': {'code': 'ATTESTATION_REQUIRED'},
      },
    );
    final tokens = client(
      _ServerAdapter([attestationRequired, attestationRequired]),
    );

    await expectLater(
      tokens.accessToken(),
      throwsA(
        isA<DeviceTokenException>().having(
          (error) => error.failure,
          'failure',
          DeviceTokenFailure.unavailable,
        ),
      ),
    );
    expect(attestation.resets, 1);
  });

  test('429 はレート制限として扱う', () async {
    final tokens = client(_ServerAdapter([(429, <String, Object?>{})]));

    await expectLater(
      tokens.accessToken(),
      throwsA(
        isA<DeviceTokenException>().having(
          (error) => error.failure,
          'failure',
          DeviceTokenFailure.rateLimited,
        ),
      ),
    );
  });
}
