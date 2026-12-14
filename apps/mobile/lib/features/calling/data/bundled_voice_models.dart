import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:halolang/features/calling/data/android_voice_assets.dart';
import 'package:halolang/features/calling/data/selected_sherpa_models.dart';
import 'package:halolang/features/calling/data/voice_model_installer.dart';
import 'package:halolang/features/calling/data/voice_model_manifest.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:path_provider/path_provider.dart';

class BundledVoiceModels {
  BundledVoiceModels({
    required this.publicKeyBase64,
    required this.appBuild,
    AssetBundle? assets,
    Stream<List<int>> Function(String path)? openAsset,
    Future<Directory> Function()? supportDirectory,
  }) : assets = assets ?? rootBundle,
       openAsset = openAsset ?? const AndroidVoiceAssets().open,
       supportDirectory = supportDirectory ?? getApplicationSupportDirectory;

  final String publicKeyBase64;
  final int appBuild;
  final AssetBundle assets;
  final Stream<List<int>> Function(String path) openAsset;
  final Future<Directory> Function() supportDirectory;

  Future<({SpeechInput input, SpeechOutput output})> loadSpeech() async {
    final key = base64Decode(publicKeyBase64);
    final verifier = VoiceModelManifestVerifier(
      publicKey: key,
      expectedFiles: selectedVoiceModelFiles,
      minimumBundleVersion: 1,
      appBuild: appBuild,
      maximumTotalBytes: 2 * 1024 * 1024 * 1024,
    );
    final manifest = await assets.load('assets/voice_models/manifest.json');
    final signature = await assets.load('assets/voice_models/manifest.sig');
    final root = await supportDirectory();
    await root.create(recursive: true);
    final installed = await VoiceModelInstaller(root: root, verifier: verifier)
        .install(
          manifestBytes: manifest.buffer.asUint8List(
            manifest.offsetInBytes,
            manifest.lengthInBytes,
          ),
          signatureBytes: signature.buffer.asUint8List(
            signature.offsetInBytes,
            signature.lengthInBytes,
          ),
          openAsset: openAsset,
        );
    return SelectedSherpaModels.fromInstalled(installed).createSpeech();
  }
}
