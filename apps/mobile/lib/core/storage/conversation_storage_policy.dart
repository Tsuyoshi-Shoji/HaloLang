import 'package:halolang/core/database/conversation_database.dart';

/// DBヘッダーのapplication_idに、版を含むデータ由来と消去中状態を残す。
///
/// 未知の値や旧DBの由来を推測せず、商用の最初の利用より前に判定する。
class ConversationStoragePolicy {
  const ConversationStoragePolicy(
    this._database, {
    required this.isClosedTest,
    required this.isRelease,
  });

  static const _closedTest = 0x484c0101;
  static const _development = 0x484c0102;
  static const _legacyUnknown = 0x484c0103;
  static const _commercial = 0x484c0104;
  static const _commercialPurging = 0x484c0105;

  final ConversationDatabase _database;
  final bool isClosedTest;
  final bool isRelease;

  Future<void> run() async {
    final isCommercial = isRelease && !isClosedTest;
    var policy = await _database.readStoragePolicy();
    final isUnmarked = policy == 0;
    if (isUnmarked) {
      policy = await _database.hasHistoryData()
          ? _legacyUnknown
          : isClosedTest
          ? _closedTest
          : isCommercial
          ? _commercial
          : _development;
    }
    if (!const {
      _closedTest,
      _development,
      _legacyUnknown,
      _commercial,
      _commercialPurging,
    }.contains(policy)) {
      throw StateError('unknown_conversation_storage_policy');
    }
    final currentBuildPolicy = isClosedTest
        ? _closedTest
        : isCommercial
        ? _commercial
        : _development;
    if (policy != currentBuildPolicy &&
        policy != _legacyUnknown &&
        !(isCommercial &&
            (policy == _closedTest ||
                policy == _development ||
                policy == _commercialPurging))) {
      throw StateError('conversation_build_origin_mismatch');
    }
    if ((isCommercial &&
            (policy == _closedTest ||
                policy == _development ||
                policy == _legacyUnknown)) ||
        policy == _commercialPurging) {
      await _database.transaction<void>(() async {
        await _database.deleteAllConversations();
        await _database.writeStoragePolicy(_commercialPurging);
      });
      await _database.scrubHistoryPages();
      await _database.writeStoragePolicy(_commercial);
    } else if (isUnmarked) {
      await _database.writeStoragePolicy(policy);
    }
  }
}
