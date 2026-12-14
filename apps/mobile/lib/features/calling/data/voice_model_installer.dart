import 'dart:io';

import 'package:crypto/crypto.dart' as crypto;
import 'package:halolang/features/calling/data/voice_model_manifest.dart';

class InstalledVoiceModels {
  const InstalledVoiceModels._({
    required this.directory,
    required this.manifest,
  });

  final Directory directory;
  final SignedVoiceManifest manifest;
}

class VoiceModelInstaller {
  VoiceModelInstaller({required this.root, required this.verifier});

  /// アプリ専用で、他のプロセスが書き込めない既存ディレクトリを指定する。
  final Directory root;
  final VoiceModelManifestVerifier verifier;

  Future<InstalledVoiceModels> install({
    required List<int> manifestBytes,
    required List<int> signatureBytes,
    required Stream<List<int>> Function(String path) openAsset,
  }) async {
    if (manifestBytes.isEmpty || manifestBytes.length > 65536) {
      throw const FormatException('音声モデルのマニフェストが不正です。');
    }
    final message = List<int>.unmodifiable(manifestBytes);
    final manifest = await verifier.verify(message, signatureBytes);
    final rootPath = root.absolute.path;
    if (await FileSystemEntity.type(rootPath, followLinks: false) !=
        FileSystemEntityType.directory) {
      throw FileSystemException('音声モデルの保存先がありません。', rootPath);
    }
    final manifestHash = crypto.sha256.convert(message);
    final target = Directory(
      '$rootPath${Platform.pathSeparator}voice-${manifest.bundleVersion}-$manifestHash',
    );
    if (await FileSystemEntity.type(target.path, followLinks: false) !=
        FileSystemEntityType.notFound) {
      await _verifyDirectory(target, manifest);
      return InstalledVoiceModels._(directory: target, manifest: manifest);
    }
    final staging = await Directory(rootPath).createTemp('.voice-stage-');
    var stagingOwned = true;
    try {
      final files = {
        for (final model in manifest.models)
          for (final file in model.files) file.path: file,
      };
      await manifest.verifyFiles((path) {
        final file = files[path];
        if (file == null) throw StateError('音声モデルのファイル情報がありません。');
        return _copyAsset(staging, file, openAsset(path));
      });
      await _verifyDirectory(staging, manifest);
      try {
        await staging.rename(target.path);
        stagingOwned = false;
      } on FileSystemException {
        if (await FileSystemEntity.type(target.path, followLinks: false) ==
            FileSystemEntityType.notFound) {
          rethrow;
        }
        await _verifyDirectory(target, manifest);
      }
      return InstalledVoiceModels._(directory: target, manifest: manifest);
    } finally {
      if (stagingOwned) await staging.delete(recursive: true);
    }
  }
}

Stream<List<int>> _copyAsset(
  Directory staging,
  VoiceModelFile file,
  Stream<List<int>> source,
) async* {
  final target = File(_modelPath(staging, file.path));
  await target.parent.create(recursive: true);
  final output = await target.open(mode: FileMode.writeOnly);
  var size = 0;
  try {
    await for (final chunk in source) {
      size += chunk.length;
      if (size > file.size) {
        throw const FormatException('音声モデルのサイズが一致しません。');
      }
      await output.writeFrom(chunk);
      yield chunk;
    }
    await output.flush();
  } finally {
    await output.close();
  }
}

Future<void> _verifyDirectory(
  Directory directory,
  SignedVoiceManifest manifest,
) async {
  if (await FileSystemEntity.type(directory.path, followLinks: false) !=
      FileSystemEntityType.directory) {
    throw FileSystemException('音声モデルの保存先が不正です。', directory.path);
  }
  await manifest.verifyFiles((path) async* {
    var current = directory.path;
    final parts = path.split('/');
    for (var index = 0; index < parts.length; index++) {
      current = '$current${Platform.pathSeparator}${parts[index]}';
      final expected = index == parts.length - 1
          ? FileSystemEntityType.file
          : FileSystemEntityType.directory;
      if (await FileSystemEntity.type(current, followLinks: false) !=
          expected) {
        throw FileSystemException('音声モデルのファイルが不正です。', current);
      }
    }
    yield* File(current).openRead();
  });
}

String _modelPath(Directory directory, String path) =>
    [directory.path, ...path.split('/')].join(Platform.pathSeparator);
