import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/setting/data/external_contact_form.dart';

void main() {
  test('HTTPS のフォームだけを外部ブラウザーへ渡す', () async {
    Uri? opened;
    Future<bool> launch(Uri uri) async {
      opened = uri;
      return true;
    }

    expect(
      await openExternalContactForm(
        'https://example.com/contact',
        launch: launch,
      ),
      isTrue,
    );
    expect(opened.toString(), 'https://example.com/contact');
    for (final address in [
      '',
      'http://example.com/contact',
      'https://user@example.com/contact',
      'https://example.com/contact?token=value',
      'https://example.com/contact#fragment',
    ]) {
      opened = null;
      expect(await openExternalContactForm(address, launch: launch), isFalse);
      expect(opened, isNull);
    }
  });

  test('外部フォーム起動で例外が起きたとき、失敗として返す', () async {
    Future<bool> failToLaunch(Uri uri) async {
      throw Exception('launch failed');
    }

    expect(
      await openExternalContactForm(
        'https://example.com/contact',
        launch: failToLaunch,
      ),
      isFalse,
    );
  });
}
