import 'package:flutter/services.dart';

class AndroidVoiceAssets {
  const AndroidVoiceAssets({MethodChannel? channel})
    : _channel =
          channel ?? const MethodChannel('app.halolang.mobile/voice_assets');

  final MethodChannel _channel;

  Stream<List<int>> open(String path) async* {
    final handle = await _channel.invokeMethod<int>('open', {
      'path': 'assets/voice_models/$path',
    });
    if (handle == null || handle < 0) {
      throw StateError('音声アセットを開けませんでした。');
    }
    try {
      while (true) {
        final bytes = await _channel.invokeMethod<Uint8List>('read', {
          'handle': handle,
        });
        if (bytes == null || bytes.length > 65536) {
          throw StateError('音声アセットの読み込み結果が不正です。');
        }
        if (bytes.isEmpty) break;
        yield bytes;
      }
    } finally {
      await _channel.invokeMethod<void>('close', {'handle': handle});
    }
  }
}
