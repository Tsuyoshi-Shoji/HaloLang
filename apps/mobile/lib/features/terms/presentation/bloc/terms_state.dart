part of 'terms_cubit.dart';

@freezed
abstract class TermsState with _$TermsState {
  const factory TermsState({
    @Default(OperationStatus.initial) OperationStatus loadStatus,
    @Default(OperationStatus.initial) OperationStatus saveStatus,
    LegalDocuments? documents,
  }) = _TermsState;
}
