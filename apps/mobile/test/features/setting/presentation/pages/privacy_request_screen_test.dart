import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/setting/domain/privacy_request_gateway.dart';
import 'package:halolang/features/setting/presentation/pages/privacy_request_screen.dart';

class _Gateway implements PrivacyRequestGateway {
  final keys = <String>[];

  @override
  Future<PrivacyRequestResult<PrivacyRequestCode>> issue() async =>
      PrivacyRequestSuccess((code: 'x' * 43, expiresAt: DateTime.utc(2027)));

  @override
  Future<PrivacyRequestResult<void>> confirm({
    required String caseNumber,
    required String requestCode,
    required String idempotencyKey,
  }) async {
    keys.add(idempotencyKey);
    if (keys.length == 1) {
      return const PrivacyRequestError(PrivacyRequestFailure.unavailable);
    }
    return const PrivacyRequestSuccess(null);
  }
}

class _IssueExceptionGateway implements PrivacyRequestGateway {
  int attempts = 0;

  @override
  Future<PrivacyRequestResult<PrivacyRequestCode>> issue() async {
    attempts++;
    if (attempts == 1) throw StateError('private request detail');
    return PrivacyRequestSuccess((
      code: 'x' * 43,
      expiresAt: DateTime.utc(2027),
    ));
  }

  @override
  Future<PrivacyRequestResult<void>> confirm({
    required String caseNumber,
    required String requestCode,
    required String idempotencyKey,
  }) async => const PrivacyRequestError(PrivacyRequestFailure.unavailable);
}

class _ConfirmExceptionGateway implements PrivacyRequestGateway {
  final keys = <String>[];

  @override
  Future<PrivacyRequestResult<PrivacyRequestCode>> issue() async =>
      PrivacyRequestSuccess((code: 'x' * 43, expiresAt: DateTime.utc(2027)));

  @override
  Future<PrivacyRequestResult<void>> confirm({
    required String caseNumber,
    required String requestCode,
    required String idempotencyKey,
  }) async {
    keys.add(idempotencyKey);
    if (keys.length == 1) throw Exception('private request detail');
    return const PrivacyRequestSuccess(null);
  }
}

PrivacyRequestText _text() => PrivacyRequestText(
  title: '個人情報',
  instructions: '案内',
  openForm: 'フォーム',
  issueCode: '発行',
  codeInstructions: 'コード',
  caseNumber: '受付番号',
  requestCode: '請求コード',
  confirm: '確認',
  confirmed: '確認済み',
  failure: (_) => '失敗',
);

Widget _app(PrivacyRequestGateway gateway) => MaterialApp(
  home: PrivacyRequestScreen(
    gateway: gateway,
    text: _text(),
    openForm: () async => true,
  ),
);

void main() {
  testWidgets('確認の通信失敗後、同じ内容は同じ冪等キーで再送する', (tester) async {
    final gateway = _Gateway();
    final text = PrivacyRequestText(
      title: '個人情報',
      instructions: '案内',
      openForm: 'フォーム',
      issueCode: '発行',
      codeInstructions: 'コード',
      caseNumber: '受付番号',
      requestCode: '請求コード',
      confirm: '確認',
      confirmed: '確認済み',
      failure: (_) => '失敗',
    );
    await tester.pumpWidget(
      MaterialApp(
        home: PrivacyRequestScreen(
          gateway: gateway,
          text: text,
          openForm: () async => true,
        ),
      ),
    );
    await tester.tap(find.text('発行'));
    await tester.pumpAndSettle();
    expect(find.text('x' * 43), findsWidgets);
    await tester.enterText(find.widgetWithText(TextField, '受付番号'), 'case');
    await tester.ensureVisible(find.text('確認'));
    await tester.tap(find.text('確認'));
    await tester.pumpAndSettle();
    expect(find.text('失敗'), findsOneWidget);
    await tester.tap(find.text('確認'));
    await tester.pumpAndSettle();
    expect(gateway.keys, hasLength(2));
    expect(gateway.keys[0], gateway.keys[1]);
    expect(find.text('確認済み'), findsOneWidget);
    expect(find.text('x' * 43), findsNothing);
  });

  testWidgets('コード発行例外時に失敗を表示し、再試行できる', (tester) async {
    final gateway = _IssueExceptionGateway();
    await tester.pumpWidget(_app(gateway));
    await tester.tap(find.text('発行'));
    await tester.pumpAndSettle();

    expect(find.text('失敗'), findsOneWidget);
    final reportedError = tester.takeException();
    expect(reportedError, isA<StateError>());
    expect(
      reportedError.toString(),
      contains('PrivacyRequestGateway.issue threw StateError'),
    );
    expect(reportedError.toString(), isNot(contains('private request detail')));
    expect(gateway.attempts, 1);
    await tester.tap(find.text('発行'));
    await tester.pumpAndSettle();

    expect(gateway.attempts, 2);
    expect(find.text('x' * 43), findsWidgets);
  });

  testWidgets('確認例外後も同じ冪等キーで再試行できる', (tester) async {
    final gateway = _ConfirmExceptionGateway();
    await tester.pumpWidget(_app(gateway));
    await tester.tap(find.text('発行'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, '受付番号'), 'case');
    await tester.ensureVisible(find.text('確認'));

    await tester.tap(find.text('確認'));
    await tester.pumpAndSettle();
    expect(find.text('失敗'), findsOneWidget);
    final reportedError = tester.takeException();
    expect(reportedError, isA<StateError>());
    expect(
      reportedError.toString(),
      contains('PrivacyRequestGateway.confirm threw'),
    );
    expect(reportedError.toString(), isNot(contains('private request detail')));
    await tester.tap(find.text('確認'));
    await tester.pumpAndSettle();

    expect(gateway.keys, hasLength(2));
    expect(gateway.keys[0], gateway.keys[1]);
    expect(find.text('確認済み'), findsOneWidget);
  });
}
