import 'dart:convert';

import 'package:crypto/crypto.dart' as crypto;
import 'package:cryptography/cryptography.dart' as cryptography;
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/data/voice_model_manifest.dart';

void main() {
  final algorithm = cryptography.Ed25519();
  late cryptography.SimpleKeyPair keyPair;
  late List<int> publicKey;
  const contents = <int>[1, 2, 3, 4];

  setUp(() async {
    keyPair = await algorithm.newKeyPair();
    publicKey = (await keyPair.extractPublicKey()).bytes;
  });

  Map<String, Object> manifest() => {
    'schemaVersion': 1,
    'bundleVersion': 3,
    'minimumAppBuild': 2,
    'models': [
      {
        'id': 'whisper',
        'version': 'tiny-int8',
        'license': 'MIT',
        'languages': ['ja', 'en', 'zh', 'ko'],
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
  };

  VoiceModelManifestVerifier verifier({
    int minimumBundleVersion = 2,
    int appBuild = 2,
    int maximumTotalBytes = 10,
  }) => VoiceModelManifestVerifier(
    publicKey: publicKey,
    expectedFiles: {'whisper/encoder.onnx': 'whisper'},
    minimumBundleVersion: minimumBundleVersion,
    appBuild: appBuild,
    maximumTotalBytes: maximumTotalBytes,
  );

  Future<SignedVoiceManifest> signed(
    Map<String, Object> value, {
    VoiceModelManifestVerifier? target,
  }) async {
    final bytes = utf8.encode(jsonEncode(value));
    final signature = await algorithm.sign(bytes, keyPair: keyPair);
    return (target ?? verifier()).verify(bytes, signature.bytes);
  }

  test('署名と分割されたファイルが正しいとき、モデル情報を検証できる', () async {
    final result = await signed(manifest());
    await result.verifyFiles(
      (_) => Stream.fromIterable([contents.sublist(0, 2), contents.sublist(2)]),
    );
    expect(result.bundleVersion, 3);
    expect(result.models.single.languages, ['ja', 'en', 'zh', 'ko']);
  });

  test('署名後にマニフェストを改ざんしたとき、拒否する', () async {
    final bytes = utf8.encode(jsonEncode(manifest()));
    final signature = await algorithm.sign(bytes, keyPair: keyPair);
    bytes[10] ^= 1;
    await expectLater(
      verifier().verify(bytes, signature.bytes),
      throwsFormatException,
    );
    final otherKey = await algorithm.newKeyPair();
    final wrongSignature = await algorithm.sign(
      utf8.encode(jsonEncode(manifest())),
      keyPair: otherKey,
    );
    await expectLater(
      verifier().verify(
        utf8.encode(jsonEncode(manifest())),
        wrongSignature.bytes,
      ),
      throwsFormatException,
    );
  });

  test('内容の改ざんやサイズ違いがあるとき、ファイルを拒否する', () async {
    final result = await signed(manifest());
    for (final bytes in [
      [1, 2, 3, 5],
      [1, 2, 3],
      [1, 2, 3, 4, 5],
    ]) {
      await expectLater(
        result.verifyFiles((_) => Stream.value(bytes)),
        throwsFormatException,
      );
    }
  });

  test('ファイルの読み込みが失敗したとき、検証を成功扱いにしない', () async {
    final result = await signed(manifest());
    await expectLater(
      result.verifyFiles((_) => Stream.error(StateError('read failed'))),
      throwsStateError,
    );
  });

  test('古いバージョン、非対応のアプリ、容量超過を拒否する', () async {
    await expectLater(
      signed(manifest(), target: verifier(minimumBundleVersion: 4)),
      throwsFormatException,
    );
    await expectLater(
      signed(manifest(), target: verifier(appBuild: 1)),
      throwsFormatException,
    );
    await expectLater(
      signed(manifest(), target: verifier(maximumTotalBytes: 3)),
      throwsFormatException,
    );
  });

  test('署名済みでも未許可パス、モデル不一致、重複、不足を拒否する', () async {
    Map<String, Object> withFiles(List<Object> files) => {
      ...manifest(),
      'models': [
        {
          'id': 'whisper',
          'version': 'tiny-int8',
          'license': 'MIT',
          'languages': ['ja'],
          'speakers': <String, int>{},
          'files': files,
        },
      ],
    };
    Map<String, Object> file(String path) => {
      'path': path,
      'size': contents.length,
      'sha256': crypto.sha256.convert(contents).toString(),
    };
    for (final value in [
      withFiles([file('../encoder.onnx')]),
      withFiles([file('whisper/encoder.onnx'), file('whisper/encoder.onnx')]),
      withFiles([]),
      {
        ...manifest(),
        'models': [
          {
            'id': 'other',
            'version': 'tiny',
            'license': 'MIT',
            'languages': ['ja'],
            'speakers': <String, int>{},
            'files': [file('whisper/encoder.onnx')],
          },
        ],
      },
    ]) {
      await expectLater(signed(value), throwsFormatException);
    }
  });

  test('署名済みでも不正な言語や話者を拒否する', () async {
    for (final speakers in [
      {'ja:male': -1},
      {'en:male': 0},
      {'ja:other': 0},
    ]) {
      await expectLater(
        signed({
          ...manifest(),
          'models': [
            {
              'id': 'whisper',
              'version': 'tiny',
              'license': 'MIT',
              'languages': ['ja'],
              'speakers': speakers,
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
        throwsFormatException,
      );
    }
  });
}
