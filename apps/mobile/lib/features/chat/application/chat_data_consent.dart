import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/settings_store.dart';

class ChatDataConsent {
  const ChatDataConsent(this._store);

  final SettingsStore _store;

  // 告知内容を重要変更した場合は、このバージョンを更新する。
  static const noticeVersion = '1';

  String _key(bool storesContextOnServer) => storesContextOnServer
      ? 'chat_data_consent_server'
      : 'chat_data_consent_memory';

  Future<Result<bool>> isAccepted({required bool storesContextOnServer}) async {
    final result = await _store.read(_key(storesContextOnServer));
    return switch (result) {
      Success(value: final value) => Success(value == noticeVersion),
      Failure(kind: final kind) => Failure(kind),
    };
  }

  Future<Result<void>> accept({required bool storesContextOnServer}) =>
      _store.write(_key(storesContextOnServer), noticeVersion);

  // 職業別シナリオの入力注意（機密・顧客情報を入れない）。チャットの同意とは別に記録する。
  static const scenarioNoticeVersion = '1';
  static const _scenarioNoticeKey = 'chat_scenario_notice';

  Future<Result<bool>> isScenarioNoticeAccepted() async {
    final result = await _store.read(_scenarioNoticeKey);
    return switch (result) {
      Success(value: final value) => Success(value == scenarioNoticeVersion),
      Failure(kind: final kind) => Failure(kind),
    };
  }

  Future<Result<void>> acceptScenarioNotice() =>
      _store.write(_scenarioNoticeKey, scenarioNoticeVersion);
}
