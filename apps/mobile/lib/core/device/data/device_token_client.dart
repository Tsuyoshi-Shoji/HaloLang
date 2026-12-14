import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/device/domain/device_identity.dart';

/// 匿名端末トークンを取得・保持するクライアント。
///
/// `POST /v1/device/challenges` → `POST /v1/device/tokens` の順に呼ぶ。
/// トークンはメモリだけで保持し、有効期限の60秒前から更新する。
/// トークン・端末 ID・証明はログに出さない。
class DeviceTokenClient implements AccessTokenProvider {
  DeviceTokenClient({
    required this._dio,
    required this._identity,
    required this._attestation,
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  static const refreshMargin = Duration(seconds: 60);

  final Dio _dio;
  final DeviceIdentity _identity;
  final DeviceAttestation _attestation;
  final DateTime Function() _clock;

  String? _token;
  DateTime? _expiresAt;
  Future<String>? _pending;

  @override
  Future<String> accessToken() {
    final token = _token;
    final expiresAt = _expiresAt;
    if (token != null &&
        expiresAt != null &&
        _clock().toUtc().isBefore(expiresAt.subtract(refreshMargin))) {
      return Future.value(token);
    }
    // 同時に複数の API 呼び出しが来ても取得要求は1本にまとめる。
    return _pending ??= _issue().whenComplete(() => _pending = null);
  }

  @override
  void invalidate(String token) {
    if (_token != token) return;
    _token = null;
    _expiresAt = null;
  }

  Future<String> _issue() async {
    final String deviceId;
    try {
      deviceId = await _identity.loadDeviceId();
    } on Object {
      throw const DeviceTokenException(DeviceTokenFailure.unavailable);
    }
    for (var attempt = 0; attempt < 2; attempt++) {
      final challenge = await _requestChallenge();
      final clientDataHash = sha256
          .convert(utf8.encode('$challenge.$deviceId'))
          .bytes;
      final proof = await _attestation.createProof(clientDataHash);
      final response = await _post('/v1/device/tokens', {
        ...proof,
        'deviceId': deviceId,
        'challenge': challenge,
        'platform': _attestation.platform.code,
      });
      if (response.statusCode == 200) {
        final (token, expiresAt) = _readToken(response.data);
        await _attestation.onAccepted();
        _token = token;
        _expiresAt = expiresAt;
        return token;
      }
      if (response.statusCode == 401 &&
          _errorCode(response.data) == 'ATTESTATION_REQUIRED' &&
          attempt == 0 &&
          await _attestation.resetAfterAttestationRequired()) {
        continue;
      }
      throw DeviceTokenException(_failureFor(response.statusCode));
    }
    throw const DeviceTokenException(DeviceTokenFailure.unavailable);
  }

  Future<String> _requestChallenge() async {
    final response = await _post('/v1/device/challenges', const {});
    if (response.statusCode != 200) {
      throw DeviceTokenException(_failureFor(response.statusCode));
    }
    if (response.data case {
      'challenge': final String challenge,
    } when RegExp(r'^[A-Za-z0-9_-]{16,128}$').hasMatch(challenge)) {
      return challenge;
    }
    throw const DeviceTokenException(DeviceTokenFailure.unavailable);
  }

  Future<Response<Object?>> _post(String path, Map<String, String> data) async {
    try {
      return await _dio.post<Object?>(
        path,
        data: data,
        options: Options(
          contentType: Headers.jsonContentType,
          responseType: ResponseType.json,
          followRedirects: false,
          sendTimeout: const Duration(seconds: 10),
          receiveTimeout: const Duration(seconds: 15),
          validateStatus: (_) => true,
        ),
      );
    } on DioException {
      throw const DeviceTokenException(DeviceTokenFailure.unavailable);
    }
  }

  (String, DateTime) _readToken(Object? data) {
    if (data case {
      'accessToken': final String token,
      'expiresAt': final Object expiresAtValue,
    } when token.isNotEmpty) {
      final expiresAt = switch (expiresAtValue) {
        final String value => DateTime.tryParse(value)?.toUtc(),
        final int seconds => DateTime.fromMillisecondsSinceEpoch(
          seconds * 1000,
          isUtc: true,
        ),
        _ => null,
      };
      if (expiresAt != null && expiresAt.isAfter(_clock().toUtc())) {
        return (token, expiresAt);
      }
    }
    throw const DeviceTokenException(DeviceTokenFailure.unavailable);
  }

  String? _errorCode(Object? data) => switch (data) {
    {'error': {'code': final String code}} => code,
    _ => null,
  };

  DeviceTokenFailure _failureFor(int? statusCode) => switch (statusCode) {
    429 => DeviceTokenFailure.rateLimited,
    _ => DeviceTokenFailure.unavailable,
  };
}
