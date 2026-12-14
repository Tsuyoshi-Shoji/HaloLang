import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart' as crypto;
import 'package:cryptography/cryptography.dart' as cryptography;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/data/bundled_voice_models.dart';
import 'package:halolang/features/calling/data/selected_sherpa_models.dart';
import 'package:halolang/features/calling/data/sherpa_speech_input.dart';

class _Bundle extends CachingAssetBundle {
  _Bundle(this.manifest, this.signature);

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

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const contents = <int>[1, 2, 3];
  late Directory root;
  late List<int> manifest;
  late List<int> signature;
  late String publicKey;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('halolang_bundled_models_');
    final key = await cryptography.Ed25519().newKeyPair();
    publicKey = base64Encode((await key.extractPublicKey()).bytes);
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
    manifest = utf8.encode(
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
                      'size': contents.length,
                      'sha256': crypto.sha256.convert(contents).toString(),
                    },
              ],
            },
        ],
      }),
    );
    signature = (await cryptography.Ed25519().sign(
      manifest,
      keyPair: key,
    )).bytes;
  });

  tearDown(() async => root.delete(recursive: true));

  test('署名済みモデルを配置し、認識器と合成器に接続する', () async {
    final models = BundledVoiceModels(
      publicKeyBase64: publicKey,
      appBuild: 1,
      assets: _Bundle(manifest, signature),
      openAsset: (_) => Stream.value(contents),
      supportDirectory: () async => root,
    );
    final speech = await models.loadSpeech();
    final input = speech.input as SherpaSpeechInput;
    expect(await File(input.encoder).readAsBytes(), contents);
    await input.close();
    await speech.output.close();
  });

  test('署名が不正なときモデルを読み込まない', () async {
    var opened = false;
    final models = BundledVoiceModels(
      publicKeyBase64: publicKey,
      appBuild: 1,
      assets: _Bundle(manifest, List.filled(64, 0)),
      openAsset: (_) {
        opened = true;
        return Stream.value(contents);
      },
      supportDirectory: () async => root,
    );
    await expectLater(models.loadSpeech(), throwsFormatException);
    expect(opened, isFalse);
    expect(await root.list().toList(), isEmpty);
  });
}
