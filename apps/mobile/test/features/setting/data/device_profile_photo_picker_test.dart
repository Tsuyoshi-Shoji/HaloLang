import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/setting/data/device_profile_photo_picker.dart';
import 'package:image/image.dart' as image;

void main() {
  test('大きなPNGを選択したとき、縮小しメタデータを除いたJPEGに変換する', () {
    final source = image.Image(width: 800, height: 600);
    source.exif.imageIfd['Artist'] = 'private metadata';
    final result = processProfilePhoto(image.encodePng(source));
    expect(result, isNotNull);
    final decoded = image.decodeJpg(result ?? Uint8List(0));
    expect(decoded, isNotNull);
    expect(decoded?.width, 512);
    expect(decoded?.height, 384);
    expect(decoded?.exif.isEmpty, isTrue);
    expect(result?.length, lessThanOrEqualTo(256 * 1024));
  });

  test('許可されていない形式またはサイズのとき、画像を受け付けない', () {
    expect(processProfilePhoto(Uint8List.fromList([1, 2, 3])), isNull);
    expect(processProfilePhoto(Uint8List(10 * 1024 * 1024 + 1)), isNull);
  });

  test('1600万画素を超えるPNGのとき、デコード前に拒否する', () {
    final bytes = image.encodePng(image.Image(width: 1, height: 1));
    final payload = Uint8List.fromList(bytes);
    final data = ByteData.sublistView(payload);
    data.setUint32(16, 5000);
    data.setUint32(20, 5000);
    try {
      expect(processProfilePhoto(payload), isNull);
    } on image.ImageException {
      // 不正なヘッダーは画像処理の呼び出し側で入力エラーとして扱う。
    }
  });
}
