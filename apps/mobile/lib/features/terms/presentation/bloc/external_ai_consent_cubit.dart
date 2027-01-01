import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';

part 'external_ai_consent_state.dart';

/// 外部 AI 処理の告知への一括同意・拒否を保存する。
///
/// 利用規約への同意とは別に記録する。保存に失敗した場合は送信境界が
/// 拒否として扱うため、ここでは再試行を案内するだけにする。
class ExternalAiConsentCubit extends Cubit<ExternalAiConsentState> {
  ExternalAiConsentCubit(this._consent) : super(const ExternalAiConsentState());

  final ExternalAiConsent _consent;

  Future<void> loadStatus() async {
    if (state.statusLoadStatus == OperationStatus.loading) return;
    emit(
      ExternalAiConsentState(
        statusLoadStatus: OperationStatus.loading,
        consentStatus: state.consentStatus,
        saveStatus: state.saveStatus,
        decision: state.decision,
      ),
    );
    final result = await _consent.status();
    if (isClosed) return;
    switch (result) {
      case Success(value: final status):
        emit(
          ExternalAiConsentState(
            statusLoadStatus: OperationStatus.success,
            consentStatus: status,
          ),
        );
      case Failure():
        emit(
          ExternalAiConsentState(
            statusLoadStatus: OperationStatus.failure,
            saveStatus: state.saveStatus,
            decision: state.decision,
          ),
        );
    }
  }

  Future<void> accept() => _save(ExternalAiConsentDecision.accepted);

  Future<void> decline() => _save(ExternalAiConsentDecision.declined);

  Future<void> _save(ExternalAiConsentDecision decision) async {
    if (state.saveStatus == OperationStatus.loading ||
        state.saveStatus == OperationStatus.success) {
      return;
    }
    emit(
      ExternalAiConsentState(
        statusLoadStatus: state.statusLoadStatus,
        consentStatus: state.consentStatus,
        saveStatus: OperationStatus.loading,
        decision: decision,
      ),
    );
    final result = switch (decision) {
      ExternalAiConsentDecision.accepted =>
        await _consent.acceptCurrentNotice(),
      ExternalAiConsentDecision.declined =>
        await _consent.declineCurrentNotice(),
    };
    if (isClosed) return;
    final consentStatus = result is Success<void>
        ? switch (decision) {
            ExternalAiConsentDecision.accepted =>
              ExternalAiConsentStatus.accepted,
            ExternalAiConsentDecision.declined =>
              ExternalAiConsentStatus.declined,
          }
        : state.consentStatus;
    emit(
      ExternalAiConsentState(
        statusLoadStatus: state.statusLoadStatus,
        consentStatus: consentStatus,
        saveStatus: result is Success<void>
            ? OperationStatus.success
            : OperationStatus.failure,
        decision: decision,
      ),
    );
  }
}
