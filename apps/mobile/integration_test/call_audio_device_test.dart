import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/data/flutter_sound_realtime_call_audio.dart';
import 'package:halolang/features/calling/domain/realtime_call_audio.dart';
import 'package:integration_test/integration_test.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets(
    '実機でマイクを開始・停止し、合成音を再生できる',
    (tester) async {
      await tester.runAsync(() async {
        final audio = FlutterSoundRealtimeCallAudio(recordSampleRate: 16000);
        StreamSubscription<Uint8List>? recording;
        try {
          expect(
            await audio.requestMicrophonePermission(),
            MicrophonePermission.granted,
          );
          await audio.open();
          final received = Completer<void>();
          recording = audio.recordedAudio.listen((chunk) {
            if (chunk.isNotEmpty && !received.isCompleted) {
              received.complete();
            }
          });
          await audio.startMicrophone();
          expect(audio.isMicrophoneRecording, isTrue);
          await received.future.timeout(const Duration(seconds: 10));
          await audio.stopMicrophone();
          expect(audio.isMicrophoneRecording, isFalse);
          await recording.cancel();
          recording = null;

          const sampleRate = 24000;
          final samples = ByteData(sampleRate ~/ 4 * 2);
          for (var index = 0; index < sampleRate ~/ 4; index++) {
            final value =
                (math.sin(2 * math.pi * 440 * index / sampleRate) * 3000)
                    .round();
            samples.setInt16(index * 2, value, Endian.little);
          }
          await audio.startPlayback();
          await audio.play(samples.buffer.asUint8List());
          await audio.stopPlayback();
        } finally {
          await recording?.cancel();
          await audio.close();
        }
      });
    },
    skip:
        kIsWeb ||
        ![
          TargetPlatform.android,
          TargetPlatform.iOS,
        ].contains(defaultTargetPlatform),
  );
}
