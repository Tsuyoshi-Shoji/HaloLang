import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/setting/domain/privacy_request_gateway.dart';
import 'package:halolang/features/setting/presentation/pages/privacy_request_screen.dart';

class _Gateway implements PrivacyRequestGateway {
  final keys = <String>[];
  bool throwOnIssue = false;
  bool throwOnConfirm = false;

  @override
  Future<PrivacyRequestResult<PrivacyRequestCode>> issue() async {
    if (throwOnIssue) throw StateError('unexpected');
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
  }) async {
    keys.add(idempotencyKey);
    if (throwOnConfirm) throw StateError('unexpected');
    if (keys.length == 1) {
      return const PrivacyRequestError(PrivacyRequestFailure.unavailable);
    }
    return const PrivacyRequestSuccess(null);
  }
}

void main() {
  for (final operation in ['発行', '確認']) {
    testWidgets('$operation の想定外例外時に操作を再開し、例外は伝播する', (tester) async {
      final gateway = _Gateway()
        ..throwOnIssue = operation == '発行'
        ..throwOnConfirm = operation == '確認';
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
      if (operation == '確認') {
        await tester.enterText(find.widgetWithText(TextField, '受付番号'), 'case');
        await tester.enterText(find.widgetWithText(TextField, '請求コード'), 'code');
      }
      await tester.ensureVisible(find.text(operation));
      final callback = tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, operation))
          .onPressed;
      expect(callback, isNotNull);
      await expectLater(
        (callback! as Future<void> Function())(),
        throwsA(isA<StateError>()),
      );
      await tester.pump();
      final button = tester.widget<FilledButton>(
        find.widgetWithText(FilledButton, operation),
      );
      expect(button.onPressed, isNotNull);
      if (operation == '確認') {
        gateway.throwOnConfirm = false;
        await tester.tap(find.text(operation));
        await tester.pumpAndSettle();
        expect(gateway.keys, hasLength(2));
        expect(gateway.keys.first, gateway.keys.last);
      }
    });
  }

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
}
