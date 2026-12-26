// SQLCipher を使う端末内 DB の試験を、実機・エミュレーター上で実行する。
// Windows ではスマート アプリ コントロールが sqlcipher.dll の読み込みを
// 拒否するため、同じ試験を Android / iOS 上で確認する。
//
// 実行例: flutter test integration_test/sqlcipher_storage_device_test.dart -d <device>
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import '../test/core/storage/legacy_settings_migration_test.dart'
    as legacy_settings_migration;
import '../test/features/calling/data/pending_call_start_database_test.dart'
    as pending_call_start;
import '../test/features/chat/data/drift_chat_session_deletion_failure_test.dart'
    as drift_chat_session_deletion_failure;
import '../test/features/chat/data/drift_chat_session_repository_test.dart'
    as drift_chat_session_repository;
import '../test/features/feedback/data/local_feedback_repository_test.dart'
    as local_feedback_repository;
import '../test/features/occupation_learning/data/local_occupation_learning_repository_test.dart'
    as local_occupation_learning_repository;

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  group('通話開始保留', pending_call_start.main);
  group('旧設定移行', legacy_settings_migration.main);
  group('会話削除の失敗', drift_chat_session_deletion_failure.main);
  group('会話履歴', drift_chat_session_repository.main);
  group('振り返り', local_feedback_repository.main);
  group('学習記録', local_occupation_learning_repository.main);
}
