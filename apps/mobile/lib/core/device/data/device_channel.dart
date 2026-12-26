import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// 端末内だけに残す秘密値（端末 ID・DB 鍵・App Attest 鍵 ID）用のストレージ。
///
/// iOS は Keychain の `first_unlock_this_device`（バックアップ・機種変更で
/// 移行されない）、iCloud 同期なし。Android は Android Keystore で暗号化される。
const deviceLocalSecureStorage = FlutterSecureStorage(
  aOptions: AndroidOptions(resetOnError: false),
  iOptions: IOSOptions(
    accessibility: KeychainAccessibility.first_unlock_this_device,
    synchronizable: false,
  ),
);

/// 段階1より前に設定・プロフィールを保存していたストレージ（移行元）。
const legacySettingsSecureStorage = FlutterSecureStorage(
  aOptions: AndroidOptions(resetOnError: false),
  iOptions: IOSOptions(
    accessibility: KeychainAccessibility.unlocked_this_device,
  ),
);

/// 端末固有機能（Block Store / Play Integrity / App Attest / バックアップ除外）の
/// ネイティブチャネル。ネイティブ側は MainActivity.kt / AppDelegate.swift。
class DeviceChannel {
  const DeviceChannel([this._channel = const MethodChannel(channelName)]);

  static const channelName = 'app.halolang.mobile/device';

  final MethodChannel _channel;

  /// Android Block Store から端末 ID を読む（未保存なら null）。
  Future<String?> readBlockStoreDeviceId() =>
      _channel.invokeMethod<String>('blockStoreRead');

  /// Android Block Store に端末 ID を保存する（クラウドバックアップなし）。
  Future<void> writeBlockStoreDeviceId(String deviceId) =>
      _channel.invokeMethod<void>('blockStoreWrite', {'value': deviceId});

  /// Play Integrity（classic）でトークンを取得する。
  Future<String?> requestIntegrityToken({
    required String nonce,
    required String cloudProjectNumber,
  }) => _channel.invokeMethod<String>('integrityToken', {
    'nonce': nonce,
    'cloudProjectNumber': cloudProjectNumber,
  });

  Future<bool> isAppAttestSupported() async =>
      await _channel.invokeMethod<bool>('appAttestSupported') ?? false;

  Future<String?> generateAppAttestKey() =>
      _channel.invokeMethod<String>('appAttestGenerateKey');

  /// attestation（CBOR）を base64 で返す。
  Future<String?> attestAppAttestKey(String keyId, List<int> clientDataHash) =>
      _channel.invokeMethod<String>('appAttestAttestKey', {
        'keyId': keyId,
        'clientDataHash': Uint8List.fromList(clientDataHash),
      });

  /// assertion（CBOR）を base64 で返す。
  Future<String?> generateAppAttestAssertion(
    String keyId,
    List<int> clientDataHash,
  ) => _channel.invokeMethod<String>('appAttestAssertion', {
    'keyId': keyId,
    'clientDataHash': Uint8List.fromList(clientDataHash),
  });

  /// バックアップ対象外のディレクトリを返す（作成済み）。
  ///
  /// Android は `Context.noBackupFilesDir`、iOS は Application Support 配下に
  /// `isExcludedFromBackup` を付けたディレクトリ。
  Future<String?> noBackupDirectory() =>
      _channel.invokeMethod<String>('noBackupDirectory');
}
