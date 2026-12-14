enum CallTimingEvent {
  speechStarted,
  speechEnded,
  vadCompleted,
  transcriptionCompleted,
  requestSent,
  approvedTextReceived,
  firstPcmReady,
  playbackStarted,
  interruptionDetected,
  playbackStopped,
}

class CallTurnTiming {
  CallTurnTiming({Duration Function()? clock})
    : _clock = clock ?? _monotonicClock();

  final Duration Function() _clock;
  final Map<CallTimingEvent, Duration> _events = {};

  void mark(CallTimingEvent event) {
    if (_events.containsKey(event)) {
      throw StateError('計測イベントが重複しています。');
    }
    final time = _clock();
    if (time.isNegative || (_events.isNotEmpty && time < _events.values.last)) {
      throw StateError('単調増加する時計が必要です。');
    }
    _events[event] = time;
  }

  Duration? elapsedBetween(CallTimingEvent start, CallTimingEvent end) {
    final startTime = _events[start];
    final endTime = _events[end];
    if (startTime == null || endTime == null) return null;
    if (endTime < startTime) {
      throw StateError('計測イベントの順序が不正です。');
    }
    return endTime - startTime;
  }

  static Duration Function() _monotonicClock() {
    final stopwatch = Stopwatch()..start();
    return () => stopwatch.elapsed;
  }
}
