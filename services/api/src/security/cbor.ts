/**
 * App Attest の検証に必要な範囲だけを扱う最小の CBOR デコーダー。
 * 対応: 符号なし/負の整数、バイト列、文字列、配列、マップ（不定長・浮動小数点・タグは非対応）。
 */
export type CborValue =
  | number
  | string
  | Buffer
  | readonly CborValue[]
  | ReadonlyMap<CborValue, CborValue>;

const MAX_DEPTH = 16;

export function decodeCbor(input: Buffer): CborValue {
  let offset = 0;

  function need(length: number): void {
    if (offset + length > input.length) throw new Error('CBOR が途中で終わっています。');
  }

  function readLength(info: number): number {
    if (info < 24) return info;
    if (info === 24) { need(1); return input.readUInt8(offset++); }
    if (info === 25) { need(2); const value = input.readUInt16BE(offset); offset += 2; return value; }
    if (info === 26) { need(4); const value = input.readUInt32BE(offset); offset += 4; return value; }
    throw new Error('非対応の CBOR 長さです。');
  }

  function read(depth: number): CborValue {
    if (depth > MAX_DEPTH) throw new Error('CBOR の入れ子が深すぎます。');
    need(1);
    const initial = input.readUInt8(offset++);
    const major = initial >> 5;
    const length = readLength(initial & 0x1f);
    switch (major) {
      case 0:
        return length;
      case 1:
        return -1 - length;
      case 2: {
        need(length);
        const value = input.subarray(offset, offset + length);
        offset += length;
        return Buffer.from(value);
      }
      case 3: {
        need(length);
        const value = input.toString('utf8', offset, offset + length);
        offset += length;
        return value;
      }
      case 4: {
        const items: CborValue[] = [];
        for (let index = 0; index < length; index++) items.push(read(depth + 1));
        return items;
      }
      case 5: {
        const map = new Map<CborValue, CborValue>();
        for (let index = 0; index < length; index++) {
          const key = read(depth + 1);
          map.set(key, read(depth + 1));
        }
        return map;
      }
      default:
        throw new Error('非対応の CBOR 型です。');
    }
  }

  const value = read(0);
  if (offset !== input.length) throw new Error('CBOR の後ろに余分なデータがあります。');
  return value;
}

export function cborField(value: CborValue, key: string): CborValue | undefined {
  return value instanceof Map ? value.get(key) : undefined;
}
