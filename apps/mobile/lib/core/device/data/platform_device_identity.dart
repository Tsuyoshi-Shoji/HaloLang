import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/core/device/domain/device_identity.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/models/unique_id.dart';

/// 端末 ID の保存実装。
///
/// - iOS: Keychain（first_unlock_this_device、同期なし）
/// - Android: Google Block Store（クラウドバックアップなし）。使えない・失敗した
///   ときは flutter_secure_storage にフォールバックする。
///
/// どこにも残っていなければ新しい UUID v4 を発行する。
class PlatformDeviceIdentity implements DeviceIdentity {
  PlatformDeviceIdentity({
    required this._storage,
    required this._useBlockStore,
    this._channel = const DeviceChannel(),
    this._createId = createUniqueId,
  });

  static const storageKey = 'halolang.device_id.v1';
  static final _uuidV4 = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  );

  final FlutterSecureStorage _storage;
  final bool _useBlockStore;
  final DeviceChannel _channel;
  final String Function() _createId;
  Future<String>? _loading;

  @override
  Future<String> loadDeviceId() =>
      _loading ??= _load().catchError((Object error) {
        _loading = null;
        throw error;
      });

  Future<String> _load() async {
    if (_useBlockStore) {
      final fromBlockStore = await _readBlockStore();
      if (fromBlockStore != null) return fromBlockStore;
    }
    final stored = await _readSecureStorage();
    if (stored != null) {
      if (_useBlockStore) await _writeBlockStore(stored);
      return stored;
    }
    final created = _createId().toLowerCase();
    if (!_uuidV4.hasMatch(created)) {
      throw StateError('Generated device ID is not UUID v4.');
    }
    await _storage.write(key: storageKey, value: created);
    if (_useBlockStore) await _writeBlockStore(created);
    return created;
  }

  Future<String?> _readBlockStore() async {
    try {
      final value = await _channel.readBlockStoreDeviceId();
      return value != null && _uuidV4.hasMatch(value) ? value : null;
    } on PlatformException {
      AppLogger.warning('device_id_block_store_read_failed');
    } on MissingPluginException {
      AppLogger.warning('device_id_block_store_unavailable');
    }
    return null;
  }

  Future<void> _writeBlockStore(String deviceId) async {
    try {
      await _channel.writeBlockStoreDeviceId(deviceId);
    } on PlatformException {
      AppLogger.warning('device_id_block_store_write_failed');
    } on MissingPluginException {
      AppLogger.warning('device_id_block_store_unavailable');
    }
  }

  Future<String?> _readSecureStorage() async {
    try {
      final value = await _storage.read(key: storageKey);
      return value != null && _uuidV4.hasMatch(value) ? value : null;
    } on PlatformException {
      AppLogger.warning('device_id_read_failed');
      return null;
    }
  }
}
