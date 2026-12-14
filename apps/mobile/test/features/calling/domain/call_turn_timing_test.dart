import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/calling/domain/call_turn_timing.dart';

void main() {
  test('発話終了と実再生開始を記録したとき、応答開始時間を計測できる', () {
    var now = Duration.zero;
    final timing = CallTurnTiming(clock: () => now);
    timing.mark(CallTimingEvent.speechEnded);
    now = const Duration(milliseconds: 350);
    timing.mark(CallTimingEvent.vadCompleted);
    now = const Duration(milliseconds: 1450);
    timing.mark(CallTimingEvent.playbackStarted);

    expect(
      timing.elapsedBetween(
        CallTimingEvent.speechEnded,
        CallTimingEvent.playbackStarted,
      ),
      const Duration(milliseconds: 1450),
    );
    expect(
      timing.elapsedBetween(
        CallTimingEvent.interruptionDetected,
        CallTimingEvent.playbackStopped,
      ),
      isNull,
    );
  });

  test('割り込みと実停止を記録したとき、その間の時間を計測できる', () {
    var now = Duration.zero;
    final timing = CallTurnTiming(clock: () => now);
    timing.mark(CallTimingEvent.interruptionDetected);
    now = const Duration(milliseconds: 180);
    timing.mark(CallTimingEvent.playbackStopped);

    expect(
      timing.elapsedBetween(
        CallTimingEvent.interruptionDetected,
        CallTimingEvent.playbackStopped,
      ),
      const Duration(milliseconds: 180),
    );
  });

  test('重複イベントや逆行する時計を受け取ったとき、誤計測を拒否する', () {
    var now = const Duration(milliseconds: 10);
    final timing = CallTurnTiming(clock: () => now);
    timing.mark(CallTimingEvent.speechEnded);

    expect(() => timing.mark(CallTimingEvent.speechEnded), throwsStateError);
    now = Duration.zero;
    expect(() => timing.mark(CallTimingEvent.vadCompleted), throwsStateError);

    now = const Duration(milliseconds: 11);
    timing.mark(CallTimingEvent.vadCompleted);
    expect(
      () => timing.elapsedBetween(
        CallTimingEvent.vadCompleted,
        CallTimingEvent.speechEnded,
      ),
      throwsStateError,
    );
  });
}
