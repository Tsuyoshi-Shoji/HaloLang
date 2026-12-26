import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/features/calling/domain/call_history_deletion_hold_store.dart';

class SecureCallHistoryDeletionHoldStore
    implements CallHistoryDeletionHoldStore {
  const SecureCallHistoryDeletionHoldStore([
    this._storage = deviceLocalSecureStorage,
  ]);

  static const _key = 'halolang.calling.history_deletion_hold.v1';

  final FlutterSecureStorage _storage;

  @override
  Future<bool> isBlocked() async {
    final value = await _storage.read(key: _key);
    return value != null;
  }

  @override
  Future<void> block() => _storage.write(key: _key, value: 'true');
}
