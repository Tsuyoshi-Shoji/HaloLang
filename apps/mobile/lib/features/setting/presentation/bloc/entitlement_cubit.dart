import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';

part 'entitlement_state.dart';
part 'entitlement_cubit.freezed.dart';

class EntitlementCubit extends Cubit<EntitlementState> {
  EntitlementCubit(this._fetch) : super(const EntitlementState());

  final FetchEntitlementUseCase _fetch;

  Future<void> refresh() async {
    if (state.status == OperationStatus.loading) return;
    emit(const EntitlementState(status: OperationStatus.loading));
    final result = await _fetch();
    if (isClosed) return;
    emit(switch (result) {
      Success(:final value) => EntitlementState(
        status: OperationStatus.success,
        plan: value,
      ),
      Failure() => const EntitlementState(status: OperationStatus.failure),
    });
  }
}
