// 端末上でもネットワーク・録音・外部AIを使わず配布用通信処理を検証する。
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import '../test/app/di/dependencies_validation_test.dart' as dependencies;
import '../test/features/calling/data/closed_test_call_client_test.dart'
    as closed_test_call;
import '../test/features/chat/data/dio_ai_chat_client_test.dart' as chat;
import '../test/features/feedback/data/feedback_consent_interceptor_test.dart'
    as feedback;
import '../test/features/setting/presentation/pages/external_ai_consent_settings_screen_test.dart'
    as consent_settings;
import '../test/features/setting/presentation/pages/subscription_screen_test.dart'
    as subscription;
import '../test/features/setting/presentation/pages/support_email_screen_test.dart'
    as support;
import '../test/features/terms/data/asset_legal_document_repository_test.dart'
    as legal_documents;
import '../test/features/terms/presentation/pages/external_ai_consent_screen_test.dart'
    as consent_screen;
import '../test/legal_release_gate_test.dart' as legal_gate;

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  group('配布用通話の模擬通信', closed_test_call.main);
  group('チャットの模擬通信', chat.main);
  group('振り返りの認証後の同意確認', feedback.main);
  group('同意と送信境界の依存関係', dependencies.main);
  group('外部AI同意の設定画面', consent_settings.main);
  group('外部AI同意の確認画面', consent_screen.main);
  group('販売停止と復元の設定画面', subscription.main);
  group('問い合わせ案内画面', support.main);
  group('法務候補の再同意案内', legal_documents.main);
  group('未承認の法務版の起動制限', legal_gate.main);
}
