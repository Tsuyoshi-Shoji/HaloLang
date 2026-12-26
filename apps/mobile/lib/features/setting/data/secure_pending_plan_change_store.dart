import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/features/setting/domain/pending_plan_change_store.dart';

class SecurePendingPlanChangeStore implements PendingPlanChangeStore {
  const SecurePendingPlanChangeStore([
    this._storage = deviceLocalSecureStorage,
  ]);

  static const _key = 'halolang.billing.pending_plan_change.v1';

  final FlutterSecureStorage _storage;

  @override
  Future<String?> read() => _storage.read(key: _key);

  @override
  Future<void> write(String value) => _storage.write(key: _key, value: value);

  @override
  Future<void> delete() => _storage.delete(key: _key);
}
