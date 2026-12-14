import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/logging/app_logger.dart';

/// iOS App Attest。
///
/// 初回（サーバーに鍵が登録される前）は attestation、受理後は assertion を送る。
/// 鍵 ID と受理済みフラグは端末内 Keychain（バックアップ対象外）に保存する。
class IosAppAttestation implements DeviceAttestation {
  IosAppAttestation({
    required this._storage,
    this._channel = const DeviceChannel(),
  });

  static const keyIdKey = 'halolang.app_attest.key_id.v1';
  static const acceptedKey = 'halolang.app_attest.accepted.v1';

  final FlutterSecureStorage _storage;
  final DeviceChannel _channel;
  String? _pendingKeyId;

  @override
  DevicePlatform get platform => DevicePlatform.ios;

  @override
  Future<Map<String, String>> createProof(List<int> clientDataHash) async {
    try {
      if (!await _channel.isAppAttestSupported()) {
        throw const DeviceTokenException(DeviceTokenFailure.unsupported);
      }
      final keyId = await _storage.read(key: keyIdKey);
      final accepted = await _storage.read(key: acceptedKey) == 'true';
      if (keyId != null && accepted) {
        final assertion = await _channel.generateAppAttestAssertion(
          keyId,
          clientDataHash,
        );
        if (assertion == null || assertion.isEmpty) throw _unavailable;
        _pendingKeyId = keyId;
        return {'keyId': keyId, 'assertion': assertion};
      }
      // 未受理の鍵は attestKey 済みの可能性があるため、常に新しい鍵で証明する。
      final newKeyId = await _generateKey();
      final attestation = await _channel.attestAppAttestKey(
        newKeyId,
        clientDataHash,
      );
      if (attestation == null || attestation.isEmpty) throw _unavailable;
      _pendingKeyId = newKeyId;
      return {'keyId': newKeyId, 'attestation': attestation};
    } on PlatformException catch (error) {
      AppLogger.warning('app_attest_failed code=${error.code}');
      // attestKey は鍵1つにつき1回しか成功しないため、失敗した鍵は捨てる。
      await _forgetKey();
      throw error.code == 'unsupported'
          ? const DeviceTokenException(DeviceTokenFailure.unsupported)
          : _unavailable;
    } on MissingPluginException {
      throw const DeviceTokenException(DeviceTokenFailure.unsupported);
    }
  }

  @override
  Future<void> onAccepted() async {
    final keyId = _pendingKeyId;
    if (keyId == null) return;
    await _storage.write(key: keyIdKey, value: keyId);
    await _storage.write(key: acceptedKey, value: 'true');
  }

  @override
  Future<bool> resetAfterAttestationRequired() async {
    await _forgetKey();
    return true;
  }

  Future<String> _generateKey() async {
    final keyId = await _channel.generateAppAttestKey();
    if (keyId == null || keyId.isEmpty) throw _unavailable;
    await _storage.write(key: keyIdKey, value: keyId);
    await _storage.delete(key: acceptedKey);
    return keyId;
  }

  Future<void> _forgetKey() async {
    _pendingKeyId = null;
    try {
      await _storage.delete(key: keyIdKey);
      await _storage.delete(key: acceptedKey);
    } on PlatformException {
      AppLogger.warning('app_attest_key_reset_failed');
    }
  }

  static const _unavailable = DeviceTokenException(
    DeviceTokenFailure.unavailable,
  );
}

/// Android Play Integrity（classic リクエスト）。
///
/// nonce は clientDataHash の base64url（パディングなし）。
class AndroidPlayIntegrity implements DeviceAttestation {
  const AndroidPlayIntegrity({
    required this.cloudProjectNumber,
    this._channel = const DeviceChannel(),
  });

  /// Google Cloud プロジェクト番号（秘密情報ではない）。
  final String cloudProjectNumber;
  final DeviceChannel _channel;

  @override
  DevicePlatform get platform => DevicePlatform.android;

  @override
  Future<Map<String, String>> createProof(List<int> clientDataHash) async {
    if (!RegExp(r'^[0-9]{1,20}$').hasMatch(cloudProjectNumber)) {
      throw const DeviceTokenException(DeviceTokenFailure.unsupported);
    }
    final nonce = base64Url.encode(clientDataHash).replaceAll('=', '');
    try {
      final token = await _channel.requestIntegrityToken(
        nonce: nonce,
        cloudProjectNumber: cloudProjectNumber,
      );
      if (token == null || token.isEmpty) {
        throw const DeviceTokenException(DeviceTokenFailure.unavailable);
      }
      return {'integrityToken': token};
    } on PlatformException catch (error) {
      AppLogger.warning('play_integrity_failed code=${error.code}');
      throw const DeviceTokenException(DeviceTokenFailure.unavailable);
    } on MissingPluginException {
      throw const DeviceTokenException(DeviceTokenFailure.unsupported);
    }
  }

  @override
  Future<void> onAccepted() async {}

  @override
  Future<bool> resetAfterAttestationRequired() async => false;
}

/// ローカル開発用（debug ビルドかつローカルホスト API のときだけ DI で使う）。
class LocalDevelopmentAttestation implements DeviceAttestation {
  const LocalDevelopmentAttestation();

  @override
  DevicePlatform get platform => DevicePlatform.local;

  @override
  Future<Map<String, String>> createProof(List<int> clientDataHash) async => {
    'attestation': 'local-development',
  };

  @override
  Future<void> onAccepted() async {}

  @override
  Future<bool> resetAfterAttestationRequired() async => false;
}
