import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/features/setting/domain/profile_photo_picker.dart';
import 'package:image/image.dart' as image;
import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';

class DeviceProfilePhotoPicker implements ProfilePhotoPicker {
  DeviceProfilePhotoPicker(this._picker) {
    _recovered = !kIsWeb && defaultTargetPlatform == TargetPlatform.android
        ? _recover()
        : Future.value(const Success(null));
  }

  final ImagePicker _picker;
  late Future<Result<String?>> _recovered;

  @override
  Future<Result<String?>> takeRecovered() async {
    final pending = _recovered;
    _recovered = Future.value(const Success(null));
    return pending;
  }

  Future<Result<String?>> _recover() async {
    try {
      final response = await _picker.retrieveLostData();
      if (response.isEmpty) return const Success(null);
      if (response.exception != null) {
        AppLogger.warning('profile_photo_recovery_failed');
        return const Failure(FailureKind.unavailable);
      }
      final files = response.files;
      if (files == null || files.length != 1) {
        AppLogger.warning('profile_photo_recovery_invalid');
        return const Failure(FailureKind.unavailable);
      }
      return _readPhoto(files.single);
    } on PlatformException {
      AppLogger.warning('profile_photo_recovery_failed');
      return const Failure(FailureKind.unavailable);
    } on MissingPluginException {
      AppLogger.warning('profile_photo_recovery_failed');
      return const Failure(FailureKind.unavailable);
    }
  }

  @override
  Future<Result<String?>> pick(ProfilePhotoSource source) async {
    try {
      final file = await _picker.pickImage(
        source: source == ProfilePhotoSource.camera
            ? ImageSource.camera
            : ImageSource.gallery,
        requestFullMetadata: false,
      );
      if (file == null) return const Success(null);
      return _readPhoto(file);
    } on PlatformException {
      AppLogger.warning('profile_photo_picker_failed');
      return const Failure(FailureKind.unavailable);
    } on MissingPluginException {
      AppLogger.warning('profile_photo_picker_unavailable');
      return const Failure(FailureKind.unavailable);
    }
  }

  Future<Result<String?>> _readPhoto(XFile file) async {
    Result<String?> result;
    try {
      if (await file.length() > 10 * 1024 * 1024) {
        result = const Failure(FailureKind.invalidInput);
      } else {
        final bytes = await file.readAsBytes();
        final encoded = await Isolate.run(() => processProfilePhoto(bytes));
        result = encoded == null
            ? const Failure(FailureKind.invalidInput)
            : Success(base64Encode(encoded));
      }
    } on FileSystemException {
      AppLogger.warning('profile_photo_read_failed');
      result = const Failure(FailureKind.storage);
    } on image.ImageException {
      result = const Failure(FailureKind.invalidInput);
    }

    if (!kIsWeb &&
        (defaultTargetPlatform == TargetPlatform.android ||
            defaultTargetPlatform == TargetPlatform.iOS)) {
      try {
        final cache = await getTemporaryDirectory();
        // iOS の写真選択は Library/Caches ではなくアプリの tmp に書き出す。
        final temp = defaultTargetPlatform == TargetPlatform.iOS
            ? Directory(
                '${cache.parent.parent.path}${Platform.pathSeparator}tmp',
              )
            : cache;
        final tempPath = await temp.resolveSymbolicLinks();
        final selected = File(file.path);
        final selectedPath = await selected.resolveSymbolicLinks();
        if (selectedPath.startsWith('$tempPath${Platform.pathSeparator}')) {
          await selected.delete();
        } else {
          AppLogger.warning('profile_photo_temporary_path_invalid');
          return const Failure(FailureKind.storage);
        }
      } on FileSystemException {
        AppLogger.warning('profile_photo_temporary_cleanup_failed');
        return const Failure(FailureKind.storage);
      } on PlatformException {
        AppLogger.warning('profile_photo_temporary_cleanup_failed');
        return const Failure(FailureKind.storage);
      } on MissingPluginException {
        AppLogger.warning('profile_photo_temporary_cleanup_failed');
        return const Failure(FailureKind.storage);
      }
    }
    return result;
  }
}

Uint8List? processProfilePhoto(Uint8List bytes) {
  if (bytes.isEmpty || bytes.length > 10 * 1024 * 1024) return null;
  final jpeg = image.JpegDecoder(maxPixels: 16000000);
  final png = image.PngDecoder(maxPixels: 16000000);
  final image.Decoder decoder;
  if (jpeg.isValidFile(bytes)) {
    decoder = jpeg;
  } else if (png.isValidFile(bytes)) {
    decoder = png;
  } else {
    return null;
  }
  final info = decoder.startDecode(bytes);
  if (info == null ||
      info.width <= 0 ||
      info.height <= 0 ||
      info.width * info.height > 16000000) {
    return null;
  }
  final decoded = decoder.decodeFrame(0);
  if (decoded == null) return null;
  final oriented = image.bakeOrientation(decoded);
  final resized = oriented.width > 512 || oriented.height > 512
      ? image.copyResize(
          oriented,
          width: oriented.width >= oriented.height ? 512 : null,
          height: oriented.height > oriented.width ? 512 : null,
        )
      : oriented;
  resized.exif = image.ExifData();
  resized.iccProfile = null;
  for (final quality in [90, 75, 60, 45, 30]) {
    final encoded = image.encodeJpg(resized, quality: quality);
    if (encoded.length <= 256 * 1024) return encoded;
  }
  return null;
}
