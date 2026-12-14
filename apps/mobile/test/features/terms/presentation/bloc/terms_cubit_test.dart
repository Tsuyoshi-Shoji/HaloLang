import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/terms/application/accept_terms_use_case.dart';
import 'package:halolang/features/terms/application/load_legal_documents_use_case.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';
import 'package:halolang/features/terms/presentation/bloc/terms_cubit.dart';
import 'package:mocktail/mocktail.dart';

class _LoadDocuments extends Mock implements LoadLegalDocumentsUseCase {}

class _AcceptTerms extends Mock implements AcceptTermsUseCase {}

void main() {
  const documents = LegalDocuments(
    terms: '開発用の規約',
    privacy: '開発用のプライバシー説明',
    version: currentLegalVersion,
  );
  late _LoadDocuments load;
  late _AcceptTerms accept;
  setUpAll(() => registerFallbackValue(documents));
  setUp(() {
    load = _LoadDocuments();
    accept = _AcceptTerms();
  });

  blocTest<TermsCubit, TermsState>(
    '文書を読み込めないとき、同意操作を呼んでも保存しない',
    build: () {
      when(
        () => load('ja'),
      ).thenAnswer((_) async => const Failure(FailureKind.document));
      return TermsCubit(load, accept);
    },
    act: (cubit) async {
      await cubit.load('ja');
      await cubit.accept(isAdultConfirmed: false);
    },
    expect: () => [
      const TermsState(loadStatus: OperationStatus.loading),
      const TermsState(loadStatus: OperationStatus.failure),
    ],
    verify: (_) => verifyNever(() => accept(any())),
  );

  blocTest<TermsCubit, TermsState>(
    '18歳以上を確認していないとき、同意を保存しない',
    build: () {
      when(() => load('ja')).thenAnswer((_) async => const Success(documents));
      return TermsCubit(load, accept);
    },
    act: (cubit) async {
      await cubit.load('ja');
      await cubit.accept(isAdultConfirmed: false);
    },
    expect: () => [
      const TermsState(loadStatus: OperationStatus.loading),
      const TermsState(
        loadStatus: OperationStatus.success,
        documents: documents,
      ),
    ],
    verify: (_) => verifyNever(() => accept(any())),
  );

  blocTest<TermsCubit, TermsState>(
    '同意保存に失敗したとき、文書を保持し再試行できる',
    build: () {
      when(() => load('ja')).thenAnswer((_) async => const Success(documents));
      var attempts = 0;
      when(() => accept(documents)).thenAnswer(
        (_) async => attempts++ == 0
            ? const Failure(FailureKind.storage)
            : const Success<void>(null),
      );
      return TermsCubit(load, accept);
    },
    act: (cubit) async {
      await cubit.load('ja');
      await cubit.accept(isAdultConfirmed: true);
      await cubit.accept(isAdultConfirmed: true);
    },
    expect: () => [
      const TermsState(loadStatus: OperationStatus.loading),
      const TermsState(
        loadStatus: OperationStatus.success,
        documents: documents,
      ),
      const TermsState(
        loadStatus: OperationStatus.success,
        documents: documents,
        saveStatus: OperationStatus.loading,
      ),
      const TermsState(
        loadStatus: OperationStatus.success,
        documents: documents,
        saveStatus: OperationStatus.failure,
      ),
      const TermsState(
        loadStatus: OperationStatus.success,
        documents: documents,
        saveStatus: OperationStatus.loading,
      ),
      const TermsState(
        loadStatus: OperationStatus.success,
        documents: documents,
        saveStatus: OperationStatus.success,
      ),
    ],
    verify: (_) => verify(() => accept(documents)).called(2),
  );

  test('表示言語変更後に古い読み込みが終わったとき、最新の文書を上書きしない', () async {
    final first = Completer<Result<LegalDocuments>>();
    when(() => load('ja')).thenAnswer((_) => first.future);
    when(() => load('en')).thenAnswer((_) async => const Success(documents));
    final cubit = TermsCubit(load, accept);
    addTearDown(cubit.close);
    final loading = cubit.load('ja');
    await cubit.load('en');
    first.complete(const Failure(FailureKind.document));
    await loading;
    expect(cubit.state.documents, same(documents));
    expect(cubit.state.loadStatus, OperationStatus.success);
  });
}
