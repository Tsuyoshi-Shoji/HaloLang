import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:mocktail/mocktail.dart';

class _SettingsStore extends Mock implements SettingsStore {}

void main() {
  test('未同意や旧版のとき、現行の一括同意として扱わない', () async {
    final store = _SettingsStore();
    final consent = ExternalAiConsent(store);
    for (final value in <String?>[null, '', 'old']) {
      when(
        () => store.read(ExternalAiConsent.storageKey),
      ).thenAnswer((_) async => Success(value));
      expect(
        (await consent.hasCurrentConsent() as Success<bool>).value,
        isFalse,
      );
    }
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => const Success(ExternalAiConsent.noticeVersion));
    expect((await consent.hasCurrentConsent() as Success<bool>).value, isTrue);
  });

  test('同意の保存または読み込みが失敗したとき、失敗を返す', () async {
    final store = _SettingsStore();
    final consent = ExternalAiConsent(store);
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => const Failure(FailureKind.storage));
    when(
      () => store.write(
        ExternalAiConsent.storageKey,
        ExternalAiConsent.noticeVersion,
      ),
    ).thenAnswer((_) async => const Failure(FailureKind.storage));

    expect(await consent.hasCurrentConsent(), isA<Failure<bool>>());
    expect(await consent.acceptCurrentNotice(), isA<Failure<void>>());
  });

  test('現行の告知への同意を保存すると、再生成後も読み取れる', () async {
    final store = _SettingsStore();
    String? saved;
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => Success(saved));
    when(() => store.write(ExternalAiConsent.storageKey, any())).thenAnswer((
      invocation,
    ) async {
      saved = invocation.positionalArguments[1] as String;
      return const Success(null);
    });

    expect(
      await ExternalAiConsent(store).acceptCurrentNotice(),
      isA<Success<void>>(),
    );
    expect(
      (await ExternalAiConsent(store).hasCurrentConsent() as Success<bool>)
          .value,
      isTrue,
    );
  });

  group('status', () {
    for (final (stored, expected) in <(String?, ExternalAiConsentStatus)>[
      (null, ExternalAiConsentStatus.notAnswered),
      ('', ExternalAiConsentStatus.notAnswered),
      (ExternalAiConsent.noticeVersion, ExternalAiConsentStatus.accepted),
      (
        'declined:${ExternalAiConsent.noticeVersion}',
        ExternalAiConsentStatus.declined,
      ),
      ('0', ExternalAiConsentStatus.reconsentRequired),
      ('declined:0', ExternalAiConsentStatus.reconsentRequired),
    ]) {
      test('保存値が「$stored」のとき、$expected になり送信可否が一致する', () async {
        final store = _SettingsStore();
        when(
          () => store.read(ExternalAiConsent.storageKey),
        ).thenAnswer((_) async => Success(stored));
        final consent = ExternalAiConsent(store);

        expect((await consent.status() as Success).value, expected);
        expect(
          await consent.allowsExternalSend(),
          expected == ExternalAiConsentStatus.accepted,
        );
      });
    }
  });

  test('同意後に拒否すると、以前の同意も無効になり送信を拒否する', () async {
    final store = _SettingsStore();
    String? saved;
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => Success(saved));
    when(() => store.write(ExternalAiConsent.storageKey, any())).thenAnswer((
      invocation,
    ) async {
      saved = invocation.positionalArguments[1] as String;
      return const Success(null);
    });
    final consent = ExternalAiConsent(store);

    await consent.acceptCurrentNotice();
    expect(await consent.allowsExternalSend(), isTrue);
    expect(await consent.declineCurrentNotice(), isA<Success<void>>());

    expect(
      (await consent.status() as Success).value,
      ExternalAiConsentStatus.declined,
    );
    expect(await consent.allowsExternalSend(), isFalse);
  });

  test('読み込みの失敗や例外のとき、送信を許可しない', () async {
    final store = _SettingsStore();
    final consent = ExternalAiConsent(store);
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => const Failure(FailureKind.corruptData));
    expect(await consent.allowsExternalSend(), isFalse);

    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenThrow(StateError('storage unavailable'));
    expect(await consent.allowsExternalSend(), isFalse);
  });

  test('拒否の保存に失敗したとき、失敗を返し同意済みにしない', () async {
    final store = _SettingsStore();
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => const Success(null));
    when(
      () => store.write(ExternalAiConsent.storageKey, any()),
    ).thenAnswer((_) async => const Failure(FailureKind.storage));
    final consent = ExternalAiConsent(store);

    expect(await consent.declineCurrentNotice(), isA<Failure<void>>());
    expect(await consent.allowsExternalSend(), isFalse);
  });
}
