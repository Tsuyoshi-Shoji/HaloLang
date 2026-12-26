import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/data/android_voice_assets.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('app.halolang.mobile/voice_assets');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  test('分割されたアセットを読み取り、終端で閉じる', () async {
    final calls = <String>[];
    var count = 0;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      switch (call.method) {
        case 'open':
          return 7;
        case 'read':
          count++;
          return Uint8List.fromList(count == 1 ? [1, 2] : []);
        case 'close':
          return null;
      }
      throw StateError('未知の操作です。');
    });
    final bytes = await const AndroidVoiceAssets()
        .open('vad/model.onnx')
        .toList();
    expect(bytes.single, [1, 2]);
    expect(calls, ['open', 'read', 'read', 'close']);
  });

  test('途中で購読を中止したとき、アセットを閉じる', () async {
    final calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      return switch (call.method) {
        'open' => 1,
        'read' => Uint8List.fromList([1]),
        'close' => null,
        _ => throw StateError('未知の操作です。'),
      };
    });
    await const AndroidVoiceAssets().open('vad/model.onnx').take(1).toList();
    expect(calls, ['open', 'read', 'close']);
  });

  test('読み込み失敗時もアセットを閉じ、エラーを通知する', () async {
    final calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      return switch (call.method) {
        'open' => 1,
        'read' => throw PlatformException(code: 'asset_io'),
        'close' => null,
        _ => throw StateError('未知の操作です。'),
      };
    });
    await expectLater(
      const AndroidVoiceAssets().open('vad/model.onnx').toList(),
      throwsA(isA<PlatformException>()),
    );
    expect(calls, ['open', 'read', 'close']);
  });
}
