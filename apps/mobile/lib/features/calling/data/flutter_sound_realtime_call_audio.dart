import 'dart:async';

import 'package:audio_session/audio_session.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_sound/flutter_sound.dart';
import 'package:halolang/features/calling/domain/realtime_call_audio.dart';
import 'package:just_audio/just_audio.dart' as ja;
import 'package:permission_handler/permission_handler.dart';

const _playbackSampleRate = 24000;

class FlutterSoundRealtimeCallAudio implements RealtimeCallAudio {
  FlutterSoundRealtimeCallAudio({
    this.recordSampleRate = 24000,
    Future<PermissionStatus> Function()? requestPermission,
    Future<bool> Function()? openSettings,
    Future<void> Function(bool? speaker)? routeOutput,
  }) : _requestPermission = requestPermission ?? Permission.microphone.request,
       _openSettings = openSettings ?? openAppSettings,
       _routeOutput = routeOutput ?? _routePlatformOutput,
       // flutter_sound の Android 再生はメディア用途に固定され出力先を切り替えられないため、通話用途で再生できる just_audio を使う。
       _player = defaultTargetPlatform == TargetPlatform.android
           ? _CommunicationCallPlayer()
           : _FlutterSoundCallPlayer();

  final int recordSampleRate;
  final Future<PermissionStatus> Function() _requestPermission;
  final Future<bool> Function() _openSettings;
  final Future<void> Function(bool? speaker) _routeOutput;
  final FlutterSoundRecorder _recorder = FlutterSoundRecorder();
  final _CallPlayer _player;
  final StreamController<Uint8List> _recordedAudio =
      StreamController<Uint8List>.broadcast();

  bool _isOpen = false;
  bool _isPlaybackStarted = false;
  bool _speakerEnabled = true;
  bool _routeApplied = false;
  Future<void> _microphoneControl = Future<void>.value();
  Future<void> _playbackControl = Future<void>.value();

  @override
  Stream<Uint8List> get recordedAudio => _recordedAudio.stream;

  @override
  bool get isMicrophoneRecording => _recorder.isRecording;

  @override
  Future<MicrophonePermission> requestMicrophonePermission() async {
    final status = await _requestPermission();
    if (status.isGranted) return MicrophonePermission.granted;
    if (status.isPermanentlyDenied) {
      return MicrophonePermission.permanentlyDenied;
    }
    return MicrophonePermission.denied;
  }

  @override
  Future<bool> openMicrophoneSettings() => _openSettings();

  @override
  Future<void> open() async {
    if (_isOpen) return;
    await _recorder.openRecorder();
    try {
      await _player.open();
      _isOpen = true;
    } on Object {
      await _recorder.closeRecorder();
      rethrow;
    }
  }

  @override
  Future<void> startMicrophone() => _controlMicrophone(() async {
    if (!_isOpen || _recorder.isRecording) return;
    await _recorder.startRecorder(
      codec: Codec.pcm16,
      toStream: _recordedAudio.sink,
      sampleRate: recordSampleRate,
      numChannels: 1,
      audioSource: defaultTargetPlatform == TargetPlatform.android
          ? AudioSource.voice_communication
          : AudioSource.defaultSource,
      enableVoiceProcessing: true,
      enableNoiseSuppression: true,
      enableEchoCancellation: true,
    );
    // 音声処理付き録音は端末を通話モードにし出力先を変えるため、録音開始後に出力先を再適用する。
    try {
      await _applyRoute();
    } on Object catch (error) {
      if (kDebugMode) {
        debugPrint('call_audio_route_failure ${error.runtimeType}');
      }
    }
  });

  @override
  Future<void> setSpeakerEnabled(bool enabled) async {
    _speakerEnabled = enabled;
    if (_isOpen) await _applyRoute();
  }

  Future<void> _applyRoute() async {
    await _routeOutput(_speakerEnabled);
    _routeApplied = true;
  }

  @override
  Future<void> stopMicrophone() => _controlMicrophone(() async {
    if (_recorder.isRecording) await _recorder.stopRecorder();
  });

  Future<void> _controlMicrophone(Future<void> Function() operation) {
    final next = _microphoneControl.then((_) => operation());
    _microphoneControl = next.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return next;
  }

  @override
  Future<void> startPlayback() => _controlPlayback(() async {
    if (!_isOpen || _isPlaybackStarted) return;
    await _player.start();
    _isPlaybackStarted = true;
  });

  @override
  Future<void> play(Uint8List bytes) async {
    if (_isPlaybackStarted && bytes.isNotEmpty) {
      await _player.play(bytes);
    }
  }

  @override
  Future<void> stopPlayback() => _controlPlayback(() async {
    _isPlaybackStarted = false;
    await _player.stop();
  });

  Future<void> _controlPlayback(Future<void> Function() operation) {
    final next = _playbackControl.then((_) => operation());
    _playbackControl = next.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return next;
  }

  @override
  Future<void> close() async {
    await stopMicrophone();
    await stopPlayback();
    if (_routeApplied) {
      _routeApplied = false;
      try {
        await _routeOutput(null);
      } on Object catch (error) {
        if (kDebugMode) {
          debugPrint('call_audio_route_reset_failure ${error.runtimeType}');
        }
      }
    }
    if (_isOpen) {
      await _player.close();
      await _recorder.closeRecorder();
      _isOpen = false;
    }
    await _recordedAudio.close();
  }
}

/// 24kHz モノラル PCM16 の AI 音声を再生する。
abstract interface class _CallPlayer {
  Future<void> open();
  Future<void> start();
  Future<void> play(Uint8List pcm);
  Future<void> stop();
  Future<void> close();
}

class _FlutterSoundCallPlayer implements _CallPlayer {
  final FlutterSoundPlayer _player = FlutterSoundPlayer();

  @override
  Future<void> open() => _player.openPlayer();

  @override
  Future<void> start() => _player.startPlayerFromStream(
    codec: Codec.pcm16,
    interleaved: true,
    numChannels: 1,
    sampleRate: _playbackSampleRate,
    bufferSize: 8192,
  );

  @override
  Future<void> play(Uint8List pcm) => _player.feedUint8FromStream(pcm);

  @override
  Future<void> stop() async {
    if (_player.isPlaying) await _player.stopPlayer();
  }

  @override
  Future<void> close() => _player.closePlayer();
}

/// 通話用途（voiceCommunication）で再生し、通話の出力先（スピーカー / 受話口）に従わせる。
class _CommunicationCallPlayer implements _CallPlayer {
  ja.AudioPlayer? _player;

  @override
  Future<void> open() async {
    final session = await AudioSession.instance;
    await session.configure(
      const AudioSessionConfiguration(
        androidAudioAttributes: AndroidAudioAttributes(
          contentType: AndroidAudioContentType.speech,
          usage: AndroidAudioUsage.voiceCommunication,
        ),
        androidAudioFocusGainType: AndroidAudioFocusGainType.gainTransient,
      ),
    );
    _player = ja.AudioPlayer(handleInterruptions: false);
  }

  @override
  Future<void> start() async {}

  @override
  Future<void> play(Uint8List pcm) async {
    final player = _player;
    if (player == null) return;
    // 会話音声を端末へ保存しないよう、ファイルではなくメモリ上の WAV を渡す。
    await player.setAudioSource(
      ja.AudioSource.uri(Uri.dataFromBytes(_wav(pcm), mimeType: 'audio/wav')),
    );
    // play は再生完了・停止で完了するが playing は true のまま残るため、次の再生に備えて一時停止に戻す。
    await player.play();
    await player.pause();
  }

  @override
  Future<void> stop() async => _player?.stop();

  @override
  Future<void> close() async {
    await _player?.dispose();
    _player = null;
  }

  static Uint8List _wav(Uint8List pcm) {
    const channels = 1;
    const bitsPerSample = 16;
    const byteRate = _playbackSampleRate * channels * bitsPerSample ~/ 8;
    final header = ByteData(44)
      ..setUint32(0, 0x52494646) // RIFF
      ..setUint32(4, 36 + pcm.length, Endian.little)
      ..setUint32(8, 0x57415645) // WAVE
      ..setUint32(12, 0x666d7420) // fmt
      ..setUint32(16, 16, Endian.little)
      ..setUint16(20, 1, Endian.little)
      ..setUint16(22, channels, Endian.little)
      ..setUint32(24, _playbackSampleRate, Endian.little)
      ..setUint32(28, byteRate, Endian.little)
      ..setUint16(32, channels * bitsPerSample ~/ 8, Endian.little)
      ..setUint16(34, bitsPerSample, Endian.little)
      ..setUint32(36, 0x64617461) // data
      ..setUint32(40, pcm.length, Endian.little);
    return Uint8List(44 + pcm.length)
      ..setAll(0, header.buffer.asUint8List())
      ..setAll(44, pcm);
  }
}

/// 通話音声の出力先を切り替える。[speaker] が null の場合は端末既定に戻す。
Future<void> _routePlatformOutput(bool? speaker) async {
  switch (defaultTargetPlatform) {
    case TargetPlatform.android:
      final manager = AndroidAudioManager();
      try {
        if (speaker == null) {
          await manager.clearCommunicationDevice();
          await manager.setMode(AndroidAudioHardwareMode.normal);
          return;
        }
        // 通信デバイスの指定は通話モード中のみ有効なため、録音側の設定に依存せず明示する。
        await manager.setMode(AndroidAudioHardwareMode.inCommunication);
        // 既定へ戻すだけでは端末によってスピーカーのままになるため、受話口も明示的に選ぶ。
        final type = speaker
            ? AndroidAudioDeviceType.builtInSpeaker
            : AndroidAudioDeviceType.builtInEarpiece;
        final devices = await manager.getAvailableCommunicationDevices();
        final target = devices
            .where((device) => device.type == type)
            .firstOrNull;
        final applied =
            target != null && await manager.setCommunicationDevice(target);
        if (kDebugMode) {
          debugPrint(
            'call_audio_route speaker=$speaker found=${target != null} '
            'applied=$applied',
          );
        }
        if (!applied) await manager.setSpeakerphoneOn(speaker);
      } on PlatformException {
        // API 31 未満では通信デバイス指定が使えないため、従来の API で切り替える。
        await manager.setSpeakerphoneOn(speaker ?? false);
      }
    case TargetPlatform.iOS:
      await AVAudioSession().overrideOutputAudioPort(
        speaker ?? false
            ? AVAudioSessionPortOverride.speaker
            : AVAudioSessionPortOverride.none,
      );
    default:
      break;
  }
}
