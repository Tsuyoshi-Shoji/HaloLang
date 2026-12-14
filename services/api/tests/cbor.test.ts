import { describe, expect, it } from 'vitest';
import { cborField, decodeCbor } from '../src/security/cbor.js';

describe('CBOR デコーダー', () => {
  it('マップ・文字列・バイト列・整数・配列を復号する', () => {
    const encoded = Buffer.concat([
      Buffer.from([0xa5]),
      Buffer.from([0x63]), Buffer.from('fmt'), Buffer.from([0x65]), Buffer.from('apple'),
      Buffer.from([0x61]), Buffer.from('n'), Buffer.from([0x18, 0xff]),
      Buffer.from([0x63]), Buffer.from('neg'), Buffer.from([0x21]),
      Buffer.from([0x61]), Buffer.from('b'), Buffer.from([0x42, 0x01, 0x02]),
      Buffer.from([0x63]), Buffer.from('arr'), Buffer.from([0x82, 0x01, 0x19, 0x01, 0x2c]),
    ]);
    const decoded = decodeCbor(encoded);
    expect(cborField(decoded, 'fmt')).toBe('apple');
    expect(cborField(decoded, 'n')).toBe(255);
    expect(cborField(decoded, 'neg')).toBe(-2);
    expect(cborField(decoded, 'b')).toEqual(Buffer.from([1, 2]));
    expect(cborField(decoded, 'arr')).toEqual([1, 300]);
    expect(cborField(decoded, 'missing')).toBeUndefined();
    expect(cborField([1], 'fmt')).toBeUndefined();
  });

  it.each([
    ['途中で終わる入力', Buffer.from([0xa1, 0x61])],
    ['後ろに余分なデータがある入力', Buffer.from([0x01, 0x02])],
    ['不定長', Buffer.from([0x5f, 0x41, 0x00, 0xff])],
    ['浮動小数点', Buffer.from([0xf9, 0x3c, 0x00])],
    ['空の入力', Buffer.alloc(0)],
    ['深すぎる入れ子', Buffer.concat([Buffer.alloc(17, 0x81), Buffer.from([0x00])])],
  ])('%sを拒否する', (_name, input) => {
    expect(() => decodeCbor(input)).toThrow();
  });
});
