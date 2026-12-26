import { describe, expect, it } from 'vitest';
import {
  advanceReconciliationCursor, decodeReconciliationCursor,
} from '../src/integrations/store-reconciliation-cursor.js';

describe('購入照合の継続カーソル', () => {
  it('旧カーソルを読み込み、新形式へ継続する', () => {
    const legacy = decodeReconciliationCursor(JSON.stringify({ pk: 'a', sk: '1' }));
    expect(legacy.current).toEqual({ pk: 'a', sk: '1' });
    const next = advanceReconciliationCursor(legacy, { pk: 'b', sk: '2' });
    expect(decodeReconciliationCursor(next).current).toEqual({ pk: 'b', sk: '2' });
  });

  it('循環が続く場合はカーソルが大きくならなくても拒否する', () => {
    let cursor: ReturnType<typeof decodeReconciliationCursor> | undefined;
    const sequence = [
      { pk: 'a', sk: '1' },
      { pk: 'b', sk: '2' },
      { pk: 'a', sk: '1' },
      { pk: 'b', sk: '2' },
    ];
    for (const key of sequence.slice(0, -1)) {
      const plaintext = advanceReconciliationCursor(cursor, key);
      cursor = decodeReconciliationCursor(plaintext);
    }
    expect(() => advanceReconciliationCursor(cursor, sequence.at(-1)))
      .toThrowError(expect.objectContaining({ statusCode: 503 }));
  });

  it('多ページの継続状態を固定サイズのまま保つ', () => {
    let cursor: ReturnType<typeof decodeReconciliationCursor> | undefined;
    for (let page = 0; page < 10_000; page += 1) {
      const plaintext = advanceReconciliationCursor(cursor, { pk: `owner-${page}`, sk: 'subscription' });
      expect(plaintext).toBeDefined();
      expect(Buffer.byteLength(plaintext!, 'utf8')).toBeLessThan(1024);
      cursor = decodeReconciliationCursor(plaintext);
    }
    expect(cursor?.current).toEqual({ pk: 'owner-9999', sk: 'subscription' });
  });

  it('不正カーソルと停滞カーソルを拒否し、空カーソルは終端とする', () => {
    for (const plaintext of [
      '{',
      JSON.stringify({ version: 1, current: { pk: 'a', sk: '1' }, anchor: { pk: 'a', sk: '1' }, power: 3, length: 0 }),
      JSON.stringify({ pk: 'a', sk: '\ud800' }),
    ]) {
      expect(() => decodeReconciliationCursor(plaintext)).toThrow();
    }
    const cursor = decodeReconciliationCursor(JSON.stringify({ pk: 'a', sk: '1' }));
    expect(() => advanceReconciliationCursor(cursor, cursor.current))
      .toThrowError(expect.objectContaining({ statusCode: 503 }));
    expect(advanceReconciliationCursor(cursor, {})).toBeUndefined();
    expect(() => advanceReconciliationCursor(cursor, null))
      .toThrowError(expect.objectContaining({ statusCode: 503 }));
  });
});
