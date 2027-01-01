import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/settings_store.dart';

/// 外部 AI へ会話内容・音声を送る処理先。
///
/// 告知画面は各値を ARB の文言に対応付けて表示する。処理先を追加・変更したら
/// [ExternalAiConsent.currentNotice] の版を上げ、再同意を求める。
enum ExternalAiProcessor {
  /// チャット応答の生成と、チャット・通話の入出力の安全性検査（Moderation）。
  openAi,

  /// AWS の自前中継を経由した通話音声の認識・応答生成・音声合成。
  qwenViaAwsRelay,
}

/// 外部 AI へ送る目的。学習・品質改善への二次利用は目的に含めない。
enum ExternalAiPurpose {
  conversationResponse,
  safetyModeration,
  speechProcessing,
  conversationFeedback,
}

/// 利用者へ提示する外部 AI 処理の告知内容と、その版。
class ExternalAiNotice {
  const ExternalAiNotice({
    required this.version,
    required this.processors,
    required this.purposes,
  });

  final String version;
  final List<ExternalAiProcessor> processors;
  final List<ExternalAiPurpose> purposes;
}

enum ExternalAiConsentStatus {
  /// 現行版の告知に同意済み。
  accepted,

  /// まだ回答していない。初回起動時の一括同意画面を表示する。
  notAnswered,

  /// 現行版の告知を拒否した。外部 AI を使う機能は利用できない。
  declined,

  /// 告知の変更やアプリのプロセス再起動により、再同意が必要。
  reconsentRequired,
}

/// 外部 AI への送信境界で、送信してよいかを判定する。
///
/// 判定できない場合（保存先の読込失敗など）も含め、許可以外はすべて拒否する。
abstract interface class ExternalAiSendGate {
  Future<bool> allowsExternalSend();
}

/// 初回に提示した外部 AI 処理の告知への一括同意を管理する。
///
/// 利用規約への同意や、チャット・通話ごとの個別の確認を、この同意の証拠として
/// 扱わない。
class ExternalAiConsent implements ExternalAiSendGate {
  const ExternalAiConsent(this._store);

  static const storageKey = 'halolang.external_ai_consent';

  /// 処理先や利用目的などの重要な告知変更時に更新する。
  static const noticeVersion = '1';

  static const currentNotice = ExternalAiNotice(
    version: noticeVersion,
    processors: ExternalAiProcessor.values,
    purposes: ExternalAiPurpose.values,
  );

  static const _declinedPrefix = 'declined:';

  final SettingsStore _store;

  Future<Result<ExternalAiConsentStatus>> status() async {
    try {
      final result = await _store.read(storageKey);
      return switch (result) {
        Success(value: null || '') => const Success(
          ExternalAiConsentStatus.notAnswered,
        ),
        Success(value: noticeVersion) => const Success(
          ExternalAiConsentStatus.accepted,
        ),
        Success(value: _declinedValue) => const Success(
          ExternalAiConsentStatus.declined,
        ),
        Success() => const Success(ExternalAiConsentStatus.reconsentRequired),
        Failure(kind: final kind) => Failure(kind),
      };
    } on Object {
      return const Failure(FailureKind.storage);
    }
  }

  Future<Result<bool>> hasCurrentConsent() async {
    final result = await status();
    return switch (result) {
      Success(value: final value) => Success(
        value == ExternalAiConsentStatus.accepted,
      ),
      Failure(kind: final kind) => Failure(kind),
    };
  }

  @override
  Future<bool> allowsExternalSend() async {
    try {
      final result = await hasCurrentConsent();
      return switch (result) {
        Success(value: true) => true,
        _ => false,
      };
    } on Object {
      return false;
    }
  }

  /// 利用者が現行の告知を確認し、明示的に同意した後に呼ぶ。
  Future<Result<void>> acceptCurrentNotice() => _writeAndConfirm(noticeVersion);

  /// 利用者が現行の告知を拒否したときに呼ぶ。以前の同意も無効になる。
  ///
  /// 保存に失敗した場合でも、呼び出し側は送信を許可しない。
  Future<Result<void>> declineCurrentNotice() =>
      _writeAndConfirm(_declinedValue);

  Future<Result<void>> _writeAndConfirm(String value) async {
    try {
      final result = await _store.write(storageKey, value);
      if (result case Failure<void>(kind: final kind)) return Failure(kind);
      return switch (await _store.read(storageKey)) {
        Success(value: final saved) when saved == value => const Success(null),
        Failure(kind: final kind) => Failure(kind),
        _ => const Failure(FailureKind.storage),
      };
    } on Object {
      return const Failure(FailureKind.storage);
    }
  }

  static const _declinedValue = '$_declinedPrefix$noticeVersion';
}
