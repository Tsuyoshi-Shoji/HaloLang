import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/setting/presentation/pages/support_email_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';

void main() {
  test('公開メールの長さとドメインラベルの境界を確認する', () {
    final domain = List.filled(3, 'a' * 62).join('.');
    final address = '${'a' * 64}@b$domain';
    expect(address.length, 254);
    expect(SupportEmailScreen.isValid(address), isTrue);
    expect(SupportEmailScreen.isValid('${address}a'), isFalse);
    expect(SupportEmailScreen.isValid('${'a' * 65}@example.org'), isFalse);
    expect(SupportEmailScreen.isValid('a@${'b' * 64}.org'), isFalse);
  });

  test('複数宛先、改行、URL、制御文字、不正な区切りを拒否する', () {
    for (final address in [
      '',
      '@example.org',
      'a@localhost',
      'a@b@example.org',
      'a@example.org,b@example.org',
      'a@example.org\r\nBcc:b@example.org',
      'a@example.org\n',
      'a@example.org?subject=hello',
      'a%0A@example.org',
      'mailto:a@example.org',
      'a\u202E@example.org',
      ' a@example.org',
      '.a@example.org',
      'a.@example.org',
      'a..b@example.org',
      'a@-example.org',
      'a@example-.org',
      'a@example..org',
    ]) {
      expect(SupportEmailScreen.isValid(address), isFalse);
    }
  });

  Widget app(Locale locale, String email) => MaterialApp(
    locale: locale,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: SupportEmailScreen(email: email),
  );

  for (final entry in {
    'ja': ['パスワード', '認証情報'],
    'en': ['passwords', 'credentials'],
    'ko': ['비밀번호', '인증 정보'],
    'zh': ['密码', '认证凭据'],
  }.entries) {
    final language = entry.key;
    testWidgets('注意事項と選択可能な宛先だけを表示する（$language）', (tester) async {
      const email = 'help.desk+test@support-site.example.org';
      await tester.pumpWidget(app(Locale(language), email));
      await tester.pumpAndSettle();
      final l10n = AppLocalizations.of(
        tester.element(find.byType(SupportEmailScreen)),
      );
      expect(l10n.localeName, startsWith(language));
      expect(find.text(l10n.privacyRequestTitle), findsOneWidget);
      expect(find.text(l10n.supportEmailInstructions), findsOneWidget);
      for (final sensitiveItem in entry.value) {
        expect(l10n.supportEmailInstructions, contains(sensitiveItem));
      }
      expect(
        tester.widget<SelectableText>(find.byType(SelectableText)).data,
        email,
      );
      expect(find.byType(TextField), findsNothing);
      expect(find.text(l10n.privacyRequestIssueCode), findsNothing);
    });
  }

  testWidgets('不正な設定値を表示しない', (tester) async {
    const invalid = 'malformed';
    await tester.pumpWidget(app(const Locale('ja'), invalid));
    await tester.pumpAndSettle();
    final l10n = AppLocalizations.of(
      tester.element(find.byType(SupportEmailScreen)),
    );
    expect(find.text(l10n.privacyRequestUnavailable), findsOneWidget);
    expect(find.text(invalid), findsNothing);
    expect(find.byType(SelectableText), findsNothing);
  });
}
