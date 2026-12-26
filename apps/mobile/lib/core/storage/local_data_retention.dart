import 'package:halolang/core/logging/app_logger.dart';

/// 会話は最終更新から90日を超えたら削除する。
const conversationRetention = Duration(days: 90);

/// 学習記録は最終利用から180日に達したら削除する。
const learningRecordRetention = Duration(days: 180);

/// 保存期間を過ぎたデータを削除できる端末内データ。
abstract interface class ExpiringLocalData {
  Future<void> deleteExpired(DateTime now);
}

/// 起動時と、日付が変わった後の復帰時に期限切れデータを削除する。
class LocalDataRetention {
  LocalDataRetention(this._targets, {DateTime Function()? clock})
    : _clock = clock ?? DateTime.now;

  final List<ExpiringLocalData> _targets;
  final DateTime Function() _clock;
  Future<void> _queue = Future.value();

  /// 前回の失敗や同日中の期限到来にも対応する。
  Future<void> runIfDue() {
    _queue = _queue.then((_) => _run());
    return _queue;
  }

  Future<void> _run() async {
    final now = _clock();
    for (final target in _targets) {
      try {
        await target.deleteExpired(now.toUtc());
      } on Object {
        AppLogger.warning('local_data_retention_failed');
      }
    }
  }
}
