import 'dart:typed_data';

import 'package:halolang/features/calling/domain/realtime_call_client.dart';

class OnDeviceCallAvailability {
  const OnDeviceCallAvailability(this.enabled);

  final bool enabled;
}

sealed class SpeechInputEvent {
  const SpeechInputEvent(this.generation);

  final int generation;
}

final class SpeechStarted extends SpeechInputEvent {
  const SpeechStarted([super.generation = 0]);
}

final class SpeechRecognized extends SpeechInputEvent {
  const SpeechRecognized(this.text, [super.generation = 0]);
  final String text;
}

abstract interface class SpeechInput {
  Stream<SpeechInputEvent> get events;

  /// reset の開始時に進め、遅延したイベントには認識開始時の世代を付ける。
  int get generation;

  Future<void> prepare(RealtimeCallRequest settings);

  Future<void> acceptPcm16(Uint8List bytes);

  Future<void> reset();

  Future<void> close();
}

class SynthesizedSpeech {
  const SynthesizedSpeech({required this.samples, required this.sampleRate});
  final Float32List samples;
  final int sampleRate;
}

abstract interface class SpeechOutput {
  Future<void> prepare(RealtimeCallRequest settings);

  Future<SynthesizedSpeech> synthesize(String text);

  Future<void> close();
}
