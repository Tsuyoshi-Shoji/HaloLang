import 'package:bloc_test/bloc_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:mocktail/mocktail.dart';

class _FetchEntitlement extends Mock implements FetchEntitlementUseCase {}

void main() {
  final fetch = _FetchEntitlement();
  blocTest<EntitlementCubit, EntitlementState>(
    '利用権取得に失敗したとき、Freeにせず再試行成功後に確認済みプランを表示する',
    build: () {
      var attempts = 0;
      when(fetch.call).thenAnswer(
        (_) async => attempts++ == 0
            ? const Failure(FailureKind.unavailable)
            : const Success(Plan.premium),
      );
      return EntitlementCubit(fetch);
    },
    act: (cubit) async {
      await cubit.refresh();
      await cubit.refresh();
    },
    expect: () => [
      const EntitlementState(status: OperationStatus.loading),
      const EntitlementState(status: OperationStatus.failure),
      const EntitlementState(status: OperationStatus.loading),
      const EntitlementState(
        status: OperationStatus.success,
        plan: Plan.premium,
      ),
    ],
    verify: (_) => verify(fetch.call).called(2),
  );
}
