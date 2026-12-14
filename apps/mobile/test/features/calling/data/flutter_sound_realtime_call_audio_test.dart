import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/data/flutter_sound_realtime_call_audio.dart';
import 'package:halolang/features/calling/domain/realtime_call_audio.dart';
import 'package:permission_handler/permission_handler.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  for (final (status, expected) in [
    (PermissionStatus.granted, MicrophonePermission.granted),
    (PermissionStatus.denied, MicrophonePermission.denied),
    (
      PermissionStatus.permanentlyDenied,
      MicrophonePermission.permanentlyDenied,
    ),
  ]) {
    test('$status のとき、マイク権限の状態を区別する', () async {
      final audio = FlutterSoundRealtimeCallAudio(
        requestPermission: () async => status,
      );
      expect(await audio.requestMicrophonePermission(), expected);
      await audio.close();
    });
  }

  test('設定画面を開く操作のとき、プラグインの結果を返す', () async {
    var called = false;
    final audio = FlutterSoundRealtimeCallAudio(
      openSettings: () async {
        called = true;
        return true;
      },
    );
    expect(await audio.openMicrophoneSettings(), isTrue);
    expect(called, isTrue);
    await audio.close();
  });
}
