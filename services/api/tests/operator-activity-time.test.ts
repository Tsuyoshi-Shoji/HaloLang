import { describe, expect, it } from 'vitest';
import { classifyOperatorActivityTime } from '../src/domain/operator-activity-time.js';

const now = Date.UTC(2026, 11, 17, 12);
const period = 14 * 86_400_000;

describe('責任者の活動時刻の検査', () => {
  it('14日の境界をミリ秒単位で区別する', () => {
    expect(classifyOperatorActivityTime(now, now)).toBe('withinPeriod');
    expect(classifyOperatorActivityTime(now, now - period + 1)).toBe('withinPeriod');
    expect(classifyOperatorActivityTime(now, now - period)).toBe('elapsed');
    expect(classifyOperatorActivityTime(now, now - period - 1)).toBe('elapsed');
  });

  it.each([undefined, null])('活動時刻の欠落 %s は経過時間を推測しない', (value) => {
    expect(classifyOperatorActivityTime(now, value)).toBe('missing');
  });

  it.each([
    -1, now + 1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, '123', {}, [],
  ])('不正な活動時刻 %s を拒否する', (value) => {
    expect(classifyOperatorActivityTime(now, value)).toBe('invalid');
  });

  it.each([
    undefined, null, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, '123', {},
  ])('時計が不正な場合 %s は活動時刻を受け付けない', (value) => {
    expect(classifyOperatorActivityTime(value, now)).toBe('invalid');
    expect(classifyOperatorActivityTime(value, undefined)).toBe('invalid');
  });
});
