export type OperatorActivityTimeStatus = 'withinPeriod' | 'elapsed' | 'missing' | 'invalid';

const inactivityPeriodMs = 14 * 86_400_000;

// 時刻差のみの判定。活動証拠の真正性や販売許可は判定しない。
export function classifyOperatorActivityTime(
  nowMs: unknown,
  activityAtMs: unknown,
): OperatorActivityTimeStatus {
  if (typeof nowMs !== 'number' || !Number.isSafeInteger(nowMs) || nowMs < 0) return 'invalid';
  if (activityAtMs === undefined || activityAtMs === null) return 'missing';
  if (typeof activityAtMs !== 'number' || !Number.isSafeInteger(activityAtMs) ||
      activityAtMs < 0 || activityAtMs > nowMs) return 'invalid';
  return nowMs - activityAtMs >= inactivityPeriodMs ? 'elapsed' : 'withinPeriod';
}
