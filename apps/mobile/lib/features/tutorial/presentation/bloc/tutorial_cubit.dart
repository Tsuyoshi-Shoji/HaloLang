import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/tutorial/application/complete_tutorial_use_case.dart';

part 'tutorial_state.dart';
part 'tutorial_cubit.freezed.dart';

class TutorialCubit extends Cubit<TutorialState> {
  TutorialCubit(this._complete) : super(const TutorialState());

  final CompleteTutorialUseCase _complete;

  void changePage(int page) {
    if (page < 0 || page > 3 || state.status == OperationStatus.loading) return;
    emit(state.copyWith(page: page));
  }

  Future<void> complete() async {
    if (state.page != 3 ||
        state.status == OperationStatus.loading ||
        state.status == OperationStatus.success) {
      return;
    }
    emit(state.copyWith(status: OperationStatus.loading));
    final result = await _complete();
    if (isClosed) return;
    emit(
      state.copyWith(
        status: result is Success<void>
            ? OperationStatus.success
            : OperationStatus.failure,
      ),
    );
  }
}
