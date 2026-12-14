import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MemoryDeviceRepository } from '../src/repositories/device-repository.js';

describe('端末リポジトリ（メモリ）', () => {
  const now = 1_900_000_000;

  it('チャレンジは有効期限内に1回だけ消費できる', async () => {
    const repository = new MemoryDeviceRepository();
    await repository.saveChallenge('challenge-a', now + 300);
    await repository.saveChallenge('challenge-b', now + 300);
    expect(await repository.consumeChallenge('challenge-a', now)).toBe(true);
    expect(await repository.consumeChallenge('challenge-a', now)).toBe(false);
    expect(await repository.consumeChallenge('unknown', now)).toBe(false);
    expect(await repository.consumeChallenge('challenge-b', now + 300)).toBe(false);
    expect(await repository.consumeChallenge('challenge-b', now)).toBe(false);
  });

  it('App Attest のカウンタは直前の値と鍵が一致する場合だけ進める', async () => {
    const repository = new MemoryDeviceRepository();
    const deviceId = randomUUID();
    await repository.saveKey(deviceId, { keyId: 'key', publicKeyPem: 'pem', counter: 0 });
    expect(await repository.advanceCounter(deviceId, 'key', 0, 1)).toBe(true);
    expect(await repository.advanceCounter(deviceId, 'key', 0, 2)).toBe(false);
    expect(await repository.advanceCounter(deviceId, 'other', 1, 2)).toBe(false);
    expect(await repository.loadKey(deviceId)).toEqual({ keyId: 'key', publicKeyPem: 'pem', counter: 1 });
  });
});
