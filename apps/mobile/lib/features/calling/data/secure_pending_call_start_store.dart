import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';

class SecurePendingCallStartStore implements PendingCallStartStore {
  const SecurePendingCallStartStore([this._storage = deviceLocalSecureStorage]);

  static const _key = 'halolang.calling.pending_start.v1';
  final FlutterSecureStorage _storage;

  @override
  Future<String?> read() => _storage.read(key: _key);

  @override
  Future<void> write(String value) => _storage.write(key: _key, value: value);

  @override
  Future<bool> clearIfMatches(String value) async => false;
}
