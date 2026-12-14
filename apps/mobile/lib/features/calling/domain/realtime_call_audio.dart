import 'dart:typed_data';

enum MicrophonePermission { granted, denied, permanentlyDenied }

abstract interface class RealtimeCallAudio {
  Stream<Uint8List> get recordedAudio;

  bool get isMicrophoneRecording;

  Future<MicrophonePermission> requestMicrophonePermission();

  Future<bool> openMicrophoneSettings();

  Future<void> open();

  Future<void> startMicrophone();

  Future<void> stopMicrophone();

  Future<void> startPlayback();

  Future<void> play(Uint8List bytes);

  Future<void> stopPlayback();

  /// 通話音声の出力先をスピーカー（true）または受話口（false）にする。
  Future<void> setSpeakerEnabled(bool enabled);

  Future<void> close();
}
