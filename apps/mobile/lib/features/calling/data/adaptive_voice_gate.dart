import 'dart:math' as math;
import 'dart:typed_data';

class AdaptiveVoiceGate {
  static const _historyLength = 64;
  static const _holdFrames = 6;

  final _levels = <double>[];
  double _threshold = 0.003;
  int _remainingHold = 0;
  int _updates = 0;

  void reset() {
    _levels.clear();
    _threshold = 0.003;
    _remainingHold = 0;
    _updates = 0;
  }

  void process(Float32List samples, {required bool voiceActive}) {
    if (samples.isEmpty) return;
    var energy = 0.0;
    for (final sample in samples) {
      energy += sample * sample;
    }
    final level = math.sqrt(energy / samples.length);
    if (!voiceActive) {
      if (_levels.length == _historyLength) _levels.removeAt(0);
      _levels.add(level);
      if (++_updates % 8 == 0) {
        final sorted = List<double>.of(_levels)..sort();
        _threshold = (sorted[sorted.length ~/ 4] * 1.7).clamp(0.003, 0.012);
      }
    }

    if (level >= _threshold) {
      _remainingHold = _holdFrames;
    } else if (_remainingHold > 0) {
      _remainingHold--;
    } else {
      samples.fillRange(0, samples.length, 0);
    }
  }
}
