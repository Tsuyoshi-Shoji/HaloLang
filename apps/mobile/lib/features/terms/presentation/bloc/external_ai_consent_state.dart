part of 'external_ai_consent_cubit.dart';

enum ExternalAiConsentDecision { accepted, declined }

final class ExternalAiConsentState {
  const ExternalAiConsentState({
    this.saveStatus = OperationStatus.initial,
    this.decision,
  });

  final OperationStatus saveStatus;

  /// 最後に保存を試みた回答。未操作なら null。
  final ExternalAiConsentDecision? decision;

  @override
  bool operator ==(Object other) =>
      other is ExternalAiConsentState &&
      other.saveStatus == saveStatus &&
      other.decision == decision;

  @override
  int get hashCode => Object.hash(saveStatus, decision);
}
