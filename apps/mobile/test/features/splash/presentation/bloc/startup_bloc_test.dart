import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/splash/application/resolve_startup_step_use_case.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:mocktail/mocktail.dart';

class _ResolveStartup extends Mock implements ResolveStartupStepUseCase {}

void main() {
  late _ResolveStartup resolve;
  setUp(() => resolve = _ResolveStartup());

  testWidgets('初期化が3秒より長いとき、完了までスプラッシュを維持する', (tester) async {
    final pending = Completer<Result<StartupStep>>();
    when(resolve.call).thenAnswer((_) => pending.future);
    final bloc = StartupBloc(resolve);
    addTearDown(bloc.close);
    bloc.add(const StartupEvent.requested());
    await tester.pump();
    await tester.pump(const Duration(seconds: 3));
    expect(bloc.state, isA<StartupInitializing>());
    pending.complete(const Success(StartupStep.home));
    await tester.pump();
    expect(bloc.state, const StartupState.resolved(StartupStep.home));
  });

  blocTest<StartupBloc, StartupState>(
    '初期化失敗から再試行したとき、未完了ステップを再判定する',
    build: () {
      var attempts = 0;
      when(resolve.call).thenAnswer((_) async {
        return attempts++ == 0
            ? const Failure(FailureKind.storage)
            : const Success(StartupStep.terms);
      });
      return StartupBloc(resolve, minimumSplashDuration: Duration.zero);
    },
    act: (bloc) async {
      bloc.add(const StartupEvent.requested());
      await bloc.stream.firstWhere((state) => state is StartupFailure);
      bloc.add(const StartupEvent.requested());
    },
    expect: () => [
      const StartupState.initializing(),
      const StartupState.failure(FailureKind.storage),
      const StartupState.initializing(),
      const StartupState.resolved(StartupStep.terms),
    ],
    verify: (_) => verify(resolve.call).called(2),
  );
}
