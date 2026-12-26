import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:mocktail/mocktail.dart';

class _SettingsStore extends Mock implements SettingsStore {}

void main() {
  late _SettingsStore store;

  setUp(() {
    store = _SettingsStore();
    when(
      () => store.write(any(), any()),
    ).thenAnswer((_) async => const Success(null));
  });

  ExternalAiConsentCubit build() =>
      ExternalAiConsentCubit(ExternalAiConsent(store));

  blocTest<ExternalAiConsentCubit, ExternalAiConsentState>(
    '同意すると現行版の同意を保存する',
    build: build,
    act: (cubit) => cubit.accept(),
    expect: () => const [
      ExternalAiConsentState(
        saveStatus: OperationStatus.loading,
        decision: ExternalAiConsentDecision.accepted,
      ),
      ExternalAiConsentState(
        saveStatus: OperationStatus.success,
        decision: ExternalAiConsentDecision.accepted,
      ),
    ],
    verify: (_) => verify(
      () => store.write(
        ExternalAiConsent.storageKey,
        ExternalAiConsent.noticeVersion,
      ),
    ).called(1),
  );

  blocTest<ExternalAiConsentCubit, ExternalAiConsentState>(
    '拒否すると現行版の拒否を保存する',
    build: build,
    act: (cubit) => cubit.decline(),
    expect: () => const [
      ExternalAiConsentState(
        saveStatus: OperationStatus.loading,
        decision: ExternalAiConsentDecision.declined,
      ),
      ExternalAiConsentState(
        saveStatus: OperationStatus.success,
        decision: ExternalAiConsentDecision.declined,
      ),
    ],
    verify: (_) => verify(
      () => store.write(ExternalAiConsent.storageKey, 'declined:1'),
    ).called(1),
  );

  blocTest<ExternalAiConsentCubit, ExternalAiConsentState>(
    '保存に失敗すると失敗状態になり、再試行で保存できる',
    setUp: () {
      var calls = 0;
      when(() => store.write(any(), any())).thenAnswer(
        (_) async => calls++ == 0
            ? const Failure<void>(FailureKind.storage)
            : const Success(null),
      );
    },
    build: build,
    act: (cubit) async {
      await cubit.accept();
      await cubit.accept();
    },
    expect: () => const [
      ExternalAiConsentState(
        saveStatus: OperationStatus.loading,
        decision: ExternalAiConsentDecision.accepted,
      ),
      ExternalAiConsentState(
        saveStatus: OperationStatus.failure,
        decision: ExternalAiConsentDecision.accepted,
      ),
      ExternalAiConsentState(
        saveStatus: OperationStatus.loading,
        decision: ExternalAiConsentDecision.accepted,
      ),
      ExternalAiConsentState(
        saveStatus: OperationStatus.success,
        decision: ExternalAiConsentDecision.accepted,
      ),
    ],
  );

  blocTest<ExternalAiConsentCubit, ExternalAiConsentState>(
    '保存完了後の再操作では回答を上書きしない',
    build: build,
    act: (cubit) async {
      await cubit.accept();
      await cubit.decline();
    },
    skip: 2,
    expect: () => const <ExternalAiConsentState>[],
    verify: (_) => verifyNever(
      () => store.write(ExternalAiConsent.storageKey, 'declined:1'),
    ),
  );
}
