import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart' as crypto;
import 'package:cryptography/cryptography.dart' as cryptography;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/data/android_voice_assets.dart';
import 'package:halolang/features/calling/data/bundled_voice_models.dart';
import 'package:halolang/features/calling/data/selected_sherpa_models.dart';
import 'package:halolang/features/calling/data/sherpa_speech_input.dart';
import 'package:halolang/features/calling/data/voice_model_installer.dart';
import 'package:halolang/features/calling/data/voice_model_manifest.dart';
import 'package:integration_test/integration_test.dart';
import 'package:path_provider/path_provider.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('同梱アセットを分割読み込みし、中断後も再度開ける', (tester) async {
    const assets = AndroidVoiceAssets();
    final chunks = await assets.open('stream_probe.txt').toList();
    final actual = chunks.expand((chunk) => chunk).toList();
    final fixture = await rootBundle.load(
      'assets/voice_models/stream_probe.txt',
    );
    expect(
      actual,
      fixture.buffer.asUint8List(fixture.offsetInBytes, fixture.lengthInBytes),
    );
    expect(utf8.decode(actual).trim(), 'HaloLang voice asset stream test.');
    for (var index = 0; index < 5; index++) {
      expect(
        await assets.open('stream_probe.txt').take(1).toList(),
        isNotEmpty,
      );
    }
    await expectLater(
      assets.open('../legal/terms.txt').toList(),
      throwsA(isA<PlatformException>()),
    );
    await expectLater(
      assets.open('missing.txt').toList(),
      throwsA(isA<PlatformException>()),
    );
  });

  testWidgets('署名済みアセットを端末で検証して配置する', (tester) async {
    await tester.runAsync(() async {
      final temporaryRoot = await getTemporaryDirectory();
      final directory = await temporaryRoot.createTemp('voice_stream_test_');
      try {
        final fixture = await rootBundle.load(
          'assets/voice_models/stream_probe.txt',
        );
        final content = fixture.buffer.asUint8List(
          fixture.offsetInBytes,
          fixture.lengthInBytes,
        );
        final manifest = utf8.encode(
          jsonEncode({
            'schemaVersion': 1,
            'bundleVersion': 1,
            'minimumAppBuild': 1,
            'models': [
              {
                'id': 'probe',
                'version': '1',
                'license': 'test',
                'languages': ['ja'],
                'speakers': <String, int>{},
                'files': [
                  {
                    'path': 'stream_probe.txt',
                    'size': content.length,
                    'sha256': crypto.sha256.convert(content).toString(),
                  },
                ],
              },
            ],
          }),
        );
        final algorithm = cryptography.Ed25519();
        final key = await algorithm.newKeyPair();
        final signature = await algorithm.sign(manifest, keyPair: key);
        final installer = VoiceModelInstaller(
          root: directory,
          verifier: VoiceModelManifestVerifier(
            publicKey: (await key.extractPublicKey()).bytes,
            expectedFiles: {'stream_probe.txt': 'probe'},
            minimumBundleVersion: 1,
            appBuild: 1,
            maximumTotalBytes: 100,
          ),
        );
        final result = await installer.install(
          manifestBytes: manifest,
          signatureBytes: signature.bytes,
          openAsset: const AndroidVoiceAssets().open,
        );
        final file = File(
          '${result.directory.path}${Platform.pathSeparator}stream_probe.txt',
        );
        expect(await file.readAsBytes(), content);
      } finally {
        await directory.delete(recursive: true);
      }
    });
  });

  testWidgets('各ディレクトリのテストアセットを検証し音声設定へ接続する', (tester) async {
    await tester.runAsync(() async {
      final temporaryRoot = await getTemporaryDirectory();
      final directory = await temporaryRoot.createTemp('voice_bundle_test_');
      try {
        final fixture = await rootBundle.load(
          'assets/voice_models/vad/placeholder.txt',
        );
        final content = fixture.buffer.asUint8List(
          fixture.offsetInBytes,
          fixture.lengthInBytes,
        );
        final models = [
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
            {'ja:male': 5, 'ja:female': 0, 'ko:male': 5, 'ko:female': 0},
          ),
        ];
        final manifest = utf8.encode(
          jsonEncode({
            'schemaVersion': 1,
            'bundleVersion': 1,
            'minimumAppBuild': 1,
            'models': [
              for (final (id, languages, speakers) in models)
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
                          'size': content.length,
                          'sha256': crypto.sha256.convert(content).toString(),
                        },
                  ],
                },
            ],
          }),
        );
        final algorithm = cryptography.Ed25519();
        final key = await algorithm.newKeyPair();
        final signature = (await algorithm.sign(manifest, keyPair: key)).bytes;
        const assets = AndroidVoiceAssets();
        final speech = await BundledVoiceModels(
          publicKeyBase64: base64Encode((await key.extractPublicKey()).bytes),
          appBuild: 1,
          assets: _ManifestBundle(manifest, signature),
          openAsset: (path) =>
              assets.open('${path.split('/').first}/placeholder.txt'),
          supportDirectory: () async => directory,
        ).loadSpeech();
        final input = speech.input as SherpaSpeechInput;
        expect(await File(input.encoder).readAsBytes(), content);
        await input.close();
        await speech.output.close();
      } finally {
        await directory.delete(recursive: true);
      }
    });
  });
}

class _ManifestBundle extends CachingAssetBundle {
  _ManifestBundle(this.manifest, this.signature);

  final List<int> manifest;
  final List<int> signature;

  @override
  Future<ByteData> load(String key) async {
    final bytes = switch (key) {
      'assets/voice_models/manifest.json' => manifest,
      'assets/voice_models/manifest.sig' => signature,
      _ => throw StateError('アセットがありません。'),
    };
    return ByteData.sublistView(Uint8List.fromList(bytes));
  }
}
