import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/terms/application/accept_terms_use_case.dart';
import 'package:halolang/features/terms/application/load_legal_documents_use_case.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

part 'terms_state.dart';
part 'terms_cubit.freezed.dart';

class TermsCubit extends Cubit<TermsState> {
  TermsCubit(this._load, this._accept) : super(const TermsState());

  final LoadLegalDocumentsUseCase _load;
  final AcceptTermsUseCase _accept;
  int _loadID = 0;

  Future<void> load(String languageCode) async {
    if (state.saveStatus == OperationStatus.loading ||
        state.saveStatus == OperationStatus.success) {
      return;
    }
    final loadID = ++_loadID;
    emit(const TermsState(loadStatus: OperationStatus.loading));
    final result = await _load(languageCode);
    if (isClosed || loadID != _loadID) return;
    emit(switch (result) {
      Success(:final value) => TermsState(
        loadStatus: OperationStatus.success,
        documents: value,
      ),
      Failure() => const TermsState(loadStatus: OperationStatus.failure),
    });
  }

  Future<void> accept({required bool isAdultConfirmed}) async {
    final documents = state.documents;
    if (!isAdultConfirmed ||
        documents == null ||
        state.loadStatus != OperationStatus.success ||
        state.saveStatus == OperationStatus.loading ||
        state.saveStatus == OperationStatus.success) {
      return;
    }
    emit(state.copyWith(saveStatus: OperationStatus.loading));
    final result = await _accept(documents);
    if (isClosed) return;
    emit(
      state.copyWith(
        saveStatus: result is Success<void>
            ? OperationStatus.success
            : OperationStatus.failure,
      ),
    );
  }
}
