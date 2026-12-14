import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart' as crypto;
import 'package:cryptography/cryptography.dart' as cryptography;
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/selected_sherpa_models.dart';
import 'package:halolang/features/calling/data/voice_model_installer.dart';
import 'package:halolang/features/calling/data/voice_model_manifest.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';

void main() {
  const contents = <int>[1, 2, 3, 4];
  late Directory root;
  late VoiceModelInstaller installer;
  late List<int> manifest;
  late List<int> signature;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('halolang_models_');
    final algorithm = cryptography.Ed25519();
    final key = await algorithm.newKeyPair();
    installer = VoiceModelInstaller(
      root: root,
      verifier: VoiceModelManifestVerifier(
        publicKey: (await key.extractPublicKey()).bytes,
        expectedFiles: {'whisper/encoder.onnx': 'whisper'},
        minimumBundleVersion: 1,
        appBuild: 1,
        maximumTotalBytes: 16,
      ),
    );
    manifest = utf8.encode(
      jsonEncode({
        'schemaVersion': 1,
        'bundleVersion': 1,
        'minimumAppBuild': 1,
        'models': [
          {
            'id': 'whisper',
            'version': 'tiny',
            'license': 'MIT',
            'languages': ['ja'],
            'speakers': <String, int>{},
            'files': [
              {
                'path': 'whisper/encoder.onnx',
                'size': contents.length,
                'sha256': crypto.sha256.convert(contents).toString(),
              },
            ],
          },
        ],
      }),
    );
    signature = (await algorithm.sign(manifest, keyPair: key)).bytes;
  });

  tearDown(() async {
    await root.delete(recursive: true);
  });

  test('分割されたモデルを検証完了後に配置し、再実行時は検証して再利用する', () async {
    final firstChunkWritten = Completer<void>();
    final proceed = Completer<void>();
    Stream<List<int>> open(String _) async* {
      yield contents.sublist(0, 2);
      firstChunkWritten.complete();
      await proceed.future;
      yield contents.sublist(2);
    }

    final pending = installer.install(
      manifestBytes: manifest,
      signatureBytes: signature,
      openAsset: open,
    );
    await firstChunkWritten.future.timeout(const Duration(seconds: 3));
    final before = await root.list().toList();
    expect(before, hasLength(1));
    expect(before.single.path, contains('.voice-stage-'));
    proceed.complete();
    final installed = await pending;
    final file = File(
      '${installed.directory.path}${Platform.pathSeparator}whisper${Platform.pathSeparator}encoder.onnx',
    );
    expect(await file.readAsBytes(), contents);
    expect((await root.list().toList()).single.path, installed.directory.path);
    final reused = await installer.install(
      manifestBytes: manifest,
      signatureBytes: signature,
      openAsset: (_) => throw StateError('再利用時にアセットを読み込まない'),
    );
    expect(reused.directory.path, installed.directory.path);
  });

  test('コピー失敗または改ざん時は未完成の配置を残さず、再試行できる', () async {
    for (final source in [
      Stream<List<int>>.fromIterable([
        [1, 2, 3, 5],
      ]),
      Stream<List<int>>.error(StateError('read failed')),
      Stream<List<int>>.fromIterable([
        [1, 2, 3, 4, 5],
      ]),
    ]) {
      await expectLater(
        installer.install(
          manifestBytes: manifest,
          signatureBytes: signature,
          openAsset: (_) => source,
        ),
        throwsA(anyOf(isA<FormatException>(), isA<StateError>())),
      );
      expect(await root.list().toList(), isEmpty);
    }
    final installed = await installer.install(
      manifestBytes: manifest,
      signatureBytes: signature,
      openAsset: (_) => Stream.value(contents),
    );
    expect(await installed.directory.exists(), isTrue);
  });

  test('配置済みファイルが破損したとき、再利用も上書きもしない', () async {
    final installed = await installer.install(
      manifestBytes: manifest,
      signatureBytes: signature,
      openAsset: (_) => Stream.value(contents),
    );
    final file = File(
      '${installed.directory.path}${Platform.pathSeparator}whisper${Platform.pathSeparator}encoder.onnx',
    );
    await file.writeAsBytes([9, 9, 9, 9]);
    await expectLater(
      installer.install(
        manifestBytes: manifest,
        signatureBytes: signature,
        openAsset: (_) => throw StateError('破損時に上書きしない'),
      ),
      throwsFormatException,
    );
    expect(await file.readAsBytes(), [9, 9, 9, 9]);
  });

  test('署名が無効なとき、モデルの読み込みや配置を開始しない', () async {
    var opened = false;
    await expectLater(
      installer.install(
        manifestBytes: manifest,
        signatureBytes: List.filled(64, 0),
        openAsset: (_) {
          opened = true;
          return Stream.value(contents);
        },
      ),
      throwsFormatException,
    );
    expect(opened, isFalse);
    expect(await root.list().toList(), isEmpty);
  });

  test('同じモデルを同時に配置するとき、完成した同一ディレクトリを返す', () async {
    Future<InstalledVoiceModels> install() => installer.install(
      manifestBytes: manifest,
      signatureBytes: signature,
      openAsset: (_) => Stream.value(contents),
    );
    final installed = await Future.wait([install(), install()]);
    expect(installed[0].directory.path, installed[1].directory.path);
    expect(await root.list().toList(), hasLength(1));
  });

  test('検証済みモデルから言語別の話者設定を構築し、話者不足を拒否する', () async {
    final algorithm = cryptography.Ed25519();
    final key = await algorithm.newKeyPair();
    final installer = VoiceModelInstaller(
      root: root,
      verifier: VoiceModelManifestVerifier(
        publicKey: (await key.extractPublicKey()).bytes,
        expectedFiles: selectedVoiceModelFiles,
        minimumBundleVersion: 1,
        appBuild: 1,
        maximumTotalBytes: 1000,
      ),
    );
    Future<InstalledVoiceModels> install({required bool omitSpeaker}) async {
      final values = [
        ('silero', ['ja', 'en', 'zh', 'ko'], <String, int>{}),
        ('whisper', ['ja', 'en', 'zh', 'ko'], <String, int>{}),
        (
          'kokoro',
          ['en', 'zh'],
          {'en:male': 11, 'en:female': 3, 'zh:male': 49, 'zh:female': 45},
        ),
        (
          'supertonic',
          ['ja', 'ko'],
          {
            'ja:male': 5,
            if (!omitSpeaker) 'ja:female': 0,
            'ko:male': 5,
            'ko:female': 0,
          },
        ),
      ];
      final bytes = utf8.encode(
        jsonEncode({
          'schemaVersion': 1,
          'bundleVersion': 1,
          'minimumAppBuild': 1,
          'models': [
            for (final (id, languages, speakers) in values)
              {
                'id': id,
                'version': 'test',
                'license': 'test',
                'languages': languages,
                'speakers': speakers,
                'files': [
                  for (final entry in selectedVoiceModelFiles.entries)
                    if (entry.value == id)
                      {
                        'path': entry.key,
                        'size': contents.length,
                        'sha256': crypto.sha256.convert(contents).toString(),
                      },
                ],
              },
          ],
        }),
      );
      return installer.install(
        manifestBytes: bytes,
        signatureBytes: (await algorithm.sign(bytes, keyPair: key)).bytes,
        openAsset: (_) => Stream.value(contents),
      );
    }

    final selected = SelectedSherpaModels.fromInstalled(
      await install(omitSpeaker: false),
    );
    final japanese = selected.selectVoice(
      const RealtimeCallRequest(
        learningLanguage: LearningLanguage.ja,
        conversationMode: ConversationMode.daily,
        voiceType: CallVoiceType.female,
      ),
    );
    expect(japanese?.generation.sid, 0);
    expect(japanese?.generation.extra['lang'], 'ja');
    final incomplete = await install(omitSpeaker: true);
    expect(
      () => SelectedSherpaModels.fromInstalled(incomplete),
      throwsStateError,
    );
  });
}
