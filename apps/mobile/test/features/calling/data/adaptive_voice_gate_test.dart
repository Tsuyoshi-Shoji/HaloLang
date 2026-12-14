import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/data/adaptive_voice_gate.dart';

Float32List frame(double level) =>
    Float32List.fromList(List.filled(512, level));

void main() {
  test('継続する背景音より大きな音を通し、背景音に戻ると抑制する', () {
    final gate = AdaptiveVoiceGate();
    for (var i = 0; i < 24; i++) {
      gate.process(frame(0.005), voiceActive: false);
    }
    final background = frame(0.005);
    gate.process(background, voiceActive: false);
    expect(background.every((sample) => sample == 0), isTrue);

    final speech = frame(0.04);
    gate.process(speech, voiceActive: false);
    expect(speech.first, closeTo(0.04, 0.00001));
    for (var i = 0; i < 6; i++) {
      final tail = frame(0.005);
      gate.process(tail, voiceActive: true);
      expect(tail.first, isNot(0));
    }
    final ended = frame(0.005);
    gate.process(ended, voiceActive: true);
    expect(ended.first, 0);
  });

  test('リセットすると以前の騒音水準を持ち越さない', () {
    final gate = AdaptiveVoiceGate();
    for (var i = 0; i < 24; i++) {
      gate.process(frame(0.01), voiceActive: false);
    }
    gate.reset();
    final quietSpeech = frame(0.004);
    gate.process(quietSpeech, voiceActive: false);
    expect(quietSpeech.first, closeTo(0.004, 0.00001));
  });

  test('発話が長く続いても、発話音量を騒音水準として学習しない', () {
    final gate = AdaptiveVoiceGate();
    for (var i = 0; i < 80; i++) {
      final speech = frame(0.004);
      gate.process(speech, voiceActive: true);
      expect(speech.first, closeTo(0.004, 0.00001));
    }
  });
}
