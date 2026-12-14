import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/calling/domain/call_consent_repository.dart';

class LocalCallConsentRepository implements CallConsentRepository {
  const LocalCallConsentRepository(
    this._store, {
    this._key = defaultKey,
    this._noticeVersion = '2',
  });

  static const defaultKey = 'halolang.call_data_consent';

  final String _key;
  final String _noticeVersion;
  final SettingsStore _store;

  @override
  Future<Result<bool>> hasCurrentConsent() async {
    final result = await _store.read(_key);
    return switch (result) {
      Success(:final value) => Success(value == _noticeVersion),
      Failure(:final kind) => Failure(kind),
    };
  }

  @override
  Future<Result<void>> acceptCurrentNotice() =>
      _store.write(_key, _noticeVersion);
}
