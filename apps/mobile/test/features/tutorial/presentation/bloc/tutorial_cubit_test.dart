import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/tutorial/application/complete_tutorial_use_case.dart';
import 'package:halolang/features/tutorial/presentation/bloc/tutorial_cubit.dart';
import 'package:mocktail/mocktail.dart';

class _CompleteTutorial extends Mock implements CompleteTutorialUseCase {}

void main() {
  late _CompleteTutorial complete;
  setUp(() => complete = _CompleteTutorial());

  blocTest<TutorialCubit, TutorialState>(
    '最終ページより前のとき、完了を保存しない',
    build: () => TutorialCubit(complete),
    act: (cubit) => cubit.complete(),
    expect: () => <TutorialState>[],
    verify: (_) => verifyNever(complete.call),
  );

  blocTest<TutorialCubit, TutorialState>(
    '完了保存に失敗したとき、最終ページを保持する',
    build: () {
      when(
        complete.call,
      ).thenAnswer((_) async => const Failure(FailureKind.storage));
      return TutorialCubit(complete);
    },
    act: (cubit) async {
      cubit.changePage(3);
      await cubit.complete();
    },
    expect: () => [
      const TutorialState(page: 3),
      const TutorialState(page: 3, status: OperationStatus.loading),
      const TutorialState(page: 3, status: OperationStatus.failure),
    ],
    verify: (_) => verify(complete.call).called(1),
  );
}
