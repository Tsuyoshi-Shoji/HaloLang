import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/features/chat/application/chat_data_consent.dart';
import 'package:mocktail/mocktail.dart';

class _Store extends Mock implements SecureSettingsStore {}

void main() {
  test('現行版のみ同意済みとし、保存先ごとに分ける', () async {
    final store = _Store();
    final values = <String, String>{};
    when(() => store.read(any())).thenAnswer(
      (invocation) async =>
          Success(values[invocation.positionalArguments.single as String]),
    );
    when(() => store.write(any(), any())).thenAnswer((invocation) async {
      values[invocation.positionalArguments[0] as String] =
          invocation.positionalArguments[1] as String;
      return const Success(null);
    });
    final consent = ChatDataConsent(store);

    expect(
      (await consent.isAccepted(storesContextOnServer: true) as Success<bool>)
          .value,
      isFalse,
    );
    await consent.accept(storesContextOnServer: true);
    expect(
      (await consent.isAccepted(storesContextOnServer: true) as Success<bool>)
          .value,
      isTrue,
    );
    expect(
      (await consent.isAccepted(storesContextOnServer: false) as Success<bool>)
          .value,
      isFalse,
    );
    values['chat_data_consent_server'] = 'old';
    expect(
      (await consent.isAccepted(storesContextOnServer: true) as Success<bool>)
          .value,
      isFalse,
    );
  });

  test('保存の読み書き失敗を同意済みにしない', () async {
    final store = _Store();
    when(
      () => store.read(any()),
    ).thenAnswer((_) async => const Failure(FailureKind.storage));
    when(
      () => store.write(any(), any()),
    ).thenAnswer((_) async => const Failure(FailureKind.storage));
    final consent = ChatDataConsent(store);
    expect(
      await consent.isAccepted(storesContextOnServer: true),
      isA<Failure<bool>>(),
    );
    expect(
      await consent.accept(storesContextOnServer: true),
      isA<Failure<void>>(),
    );
  });
}
