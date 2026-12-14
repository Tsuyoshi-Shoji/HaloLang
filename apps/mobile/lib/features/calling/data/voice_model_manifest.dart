import 'dart:convert';

import 'package:crypto/crypto.dart' as crypto;
import 'package:cryptography/cryptography.dart' as cryptography;

class VoiceModelFile {
  const VoiceModelFile({
    required this.path,
    required this.size,
    required this.sha256,
  });

  final String path;
  final int size;
  final String sha256;
}

class VoiceModelMetadata {
  VoiceModelMetadata({
    required this.id,
    required this.version,
    required this.license,
    required List<String> languages,
    required Map<String, int> speakers,
    required List<VoiceModelFile> files,
  }) : languages = List.unmodifiable(languages),
       speakers = Map.unmodifiable(speakers),
       files = List.unmodifiable(files);

  final String id;
  final String version;
  final String license;
  final List<String> languages;
  final Map<String, int> speakers;
  final List<VoiceModelFile> files;
}

class SignedVoiceManifest {
  SignedVoiceManifest._({
    required this.bundleVersion,
    required this.minimumAppBuild,
    required List<VoiceModelMetadata> models,
  }) : models = List.unmodifiable(models);

  final int bundleVersion;
  final int minimumAppBuild;
  final List<VoiceModelMetadata> models;

  Future<void> verifyFiles(Stream<List<int>> Function(String path) open) async {
    for (final model in models) {
      for (final file in model.files) {
        var size = 0;
        final digest = await crypto.sha256
            .bind(
              open(file.path).map((chunk) {
                size += chunk.length;
                if (size > file.size) {
                  throw const FormatException('音声モデルのサイズが一致しません。');
                }
                return chunk;
              }),
            )
            .single;
        if (size != file.size || digest.toString() != file.sha256) {
          throw const FormatException('音声モデルの整合性を確認できません。');
        }
      }
    }
  }
}

class VoiceModelManifestVerifier {
  VoiceModelManifestVerifier({
    required List<int> publicKey,
    required Map<String, String> expectedFiles,
    required this.minimumBundleVersion,
    required this.appBuild,
    required this.maximumTotalBytes,
  }) : _publicKey = List.unmodifiable(publicKey),
       _expectedFiles = Map.unmodifiable(expectedFiles) {
    if (_publicKey.length != 32 ||
        _publicKey.any((byte) => byte < 0 || byte > 255) ||
        _expectedFiles.isEmpty ||
        _expectedFiles.length > 128 ||
        _expectedFiles.keys.any((path) => !_validPath(path)) ||
        _expectedFiles.values.any((id) => !_validId(id)) ||
        minimumBundleVersion < 1 ||
        appBuild < 1 ||
        maximumTotalBytes < 1) {
      throw ArgumentError('音声モデルの検証設定が不正です。');
    }
  }

  final List<int> _publicKey;
  final Map<String, String> _expectedFiles;
  final int minimumBundleVersion;
  final int appBuild;
  final int maximumTotalBytes;

  Future<SignedVoiceManifest> verify(
    List<int> manifestBytes,
    List<int> signatureBytes,
  ) async {
    if (manifestBytes.isEmpty ||
        manifestBytes.length > 65536 ||
        signatureBytes.length != 64 ||
        manifestBytes.any((byte) => byte < 0 || byte > 255) ||
        signatureBytes.any((byte) => byte < 0 || byte > 255)) {
      throw const FormatException('音声モデルの署名またはマニフェストが不正です。');
    }
    final message = List<int>.unmodifiable(manifestBytes);
    final signature = cryptography.Signature(
      List<int>.unmodifiable(signatureBytes),
      publicKey: cryptography.SimplePublicKey(
        _publicKey,
        type: cryptography.KeyPairType.ed25519,
      ),
    );
    if (!await cryptography.Ed25519().verify(message, signature: signature)) {
      throw const FormatException('音声モデルの署名を検証できません。');
    }

    final decoded = jsonDecode(utf8.decode(message));
    if (decoded is! Map<String, dynamic> ||
        !_hasKeys(decoded, {
          'schemaVersion',
          'bundleVersion',
          'minimumAppBuild',
          'models',
        }) ||
        decoded['schemaVersion'] is! int ||
        decoded['schemaVersion'] != 1 ||
        decoded['bundleVersion'] is! int ||
        decoded['minimumAppBuild'] is! int ||
        decoded['models'] is! List) {
      throw const FormatException('音声モデルのマニフェストが不正です。');
    }
    final bundleVersion = decoded['bundleVersion'] as int;
    final minimumAppBuild = decoded['minimumAppBuild'] as int;
    if (bundleVersion < minimumBundleVersion ||
        minimumAppBuild < 1 ||
        minimumAppBuild > appBuild) {
      throw const FormatException('音声モデルのバージョンが不正です。');
    }
    final modelValues = decoded['models'] as List;
    if (modelValues.isEmpty || modelValues.length > _expectedFiles.length) {
      throw const FormatException('音声モデルの一覧が不正です。');
    }
    final models = <VoiceModelMetadata>[];
    final modelIds = <String>{};
    final paths = <String>{};
    var totalBytes = 0;
    for (final value in modelValues) {
      if (value is! Map<String, dynamic> ||
          !_hasKeys(value, {
            'id',
            'version',
            'license',
            'languages',
            'speakers',
            'files',
          }) ||
          value['id'] is! String ||
          value['version'] is! String ||
          value['license'] is! String ||
          value['languages'] is! List ||
          value['speakers'] is! Map<String, dynamic> ||
          value['files'] is! List) {
        throw const FormatException('音声モデルの情報が不正です。');
      }
      final id = value['id'] as String;
      final version = value['version'] as String;
      final license = value['license'] as String;
      if (!_validId(id) ||
          !modelIds.add(id) ||
          !_validText(version) ||
          !_validText(license)) {
        throw const FormatException('音声モデルの情報が不正です。');
      }
      final languageValues = value['languages'] as List;
      final languages = <String>{};
      for (final language in languageValues) {
        if (language is! String ||
            !const {'ja', 'en', 'zh', 'ko'}.contains(language) ||
            !languages.add(language)) {
          throw const FormatException('音声モデルの言語が不正です。');
        }
      }
      if (languages.isEmpty) throw const FormatException('音声モデルの言語がありません。');
      final speakers = <String, int>{};
      final speakerValues = value['speakers'] as Map<String, dynamic>;
      for (final entry in speakerValues.entries) {
        final parts = entry.key.split(':');
        if (parts.length != 2 ||
            !languages.contains(parts[0]) ||
            !const {'male', 'female'}.contains(parts[1]) ||
            entry.value is! int ||
            (entry.value as int) < 0 ||
            (entry.value as int) > 9999) {
          throw const FormatException('音声モデルの話者が不正です。');
        }
        speakers[entry.key] = entry.value as int;
      }
      final fileValues = value['files'] as List;
      if (fileValues.isEmpty || fileValues.length > _expectedFiles.length) {
        throw const FormatException('音声モデルのファイル一覧が不正です。');
      }
      final files = <VoiceModelFile>[];
      for (final item in fileValues) {
        if (item is! Map<String, dynamic> ||
            !_hasKeys(item, {'path', 'size', 'sha256'}) ||
            item['path'] is! String ||
            item['size'] is! int ||
            item['sha256'] is! String) {
          throw const FormatException('音声モデルのファイル情報が不正です。');
        }
        final path = item['path'] as String;
        final size = item['size'] as int;
        final hash = item['sha256'] as String;
        if (!_validPath(path) ||
            _expectedFiles[path] != id ||
            !paths.add(path) ||
            size < 1 ||
            !RegExp(r'^[0-9a-f]{64}$').hasMatch(hash)) {
          throw const FormatException('音声モデルのファイル情報が不正です。');
        }
        totalBytes += size;
        if (totalBytes > maximumTotalBytes) {
          throw const FormatException('音声モデルの容量が上限を超えています。');
        }
        files.add(VoiceModelFile(path: path, size: size, sha256: hash));
      }
      models.add(
        VoiceModelMetadata(
          id: id,
          version: version,
          license: license,
          languages: languages.toList(),
          speakers: speakers,
          files: files,
        ),
      );
    }
    if (paths.length != _expectedFiles.length) {
      throw const FormatException('必要な音声モデルが不足しています。');
    }
    return SignedVoiceManifest._(
      bundleVersion: bundleVersion,
      minimumAppBuild: minimumAppBuild,
      models: models,
    );
  }
}

bool _hasKeys(Map<String, dynamic> value, Set<String> keys) =>
    value.length == keys.length && value.keys.every(keys.contains);

bool _validId(String value) =>
    RegExp(r'^[a-z0-9][a-z0-9_-]{0,63}$').hasMatch(value);

bool _validText(String value) =>
    value.trim().isNotEmpty &&
    value.length <= 128 &&
    !value.contains(RegExp(r'[\x00-\x1f\x7f]'));

bool _validPath(String path) =>
    path.length <= 256 &&
    path
        .split('/')
        .every(
          (part) =>
              part != '.' &&
              part != '..' &&
              RegExp(r'^[a-z0-9][a-z0-9_.-]{0,127}$').hasMatch(part),
        );
