import { createHash } from 'node:crypto';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  CostGuardCallRetention, callRetentionGateKey, type StopDispatchResult, type StopTarget,
} from '../src/integrations/cost-guard-call-retention.js';
import { costGuardKey } from '../src/integrations/cost-guard-ledger.js';
import { DynamoCostGuardStore, MemoryCostGuardStore, type GuardStore } from '../src/repositories/cost-guard-store.js';

const day = 86_400_000;
const device = { deviceId: 'device-a', platform: 'ios' };
const callId = 'call-a';

async function setup(count = 0) {
  let now = Date.UTC(2026, 0, 1);
  const store = new MemoryCostGuardStore();
  const retention = new CostGuardCallRetention(store, () => now);
  const id = '11111111-1111-4111-8111-111111111111';
  const targets = Array.from({ length: count }, (_, index) =>
    costGuardKey(`OP#${index.toString(16).padStart(64, '0')}`));
  await store.transact(async (tx) => {
    await retention.initialize(tx, id, now);
    const primary = costGuardKey(`CALL#${id}`);
    await tx.get(primary);
    tx.put(primary, { reservationId: id, device, callId, ownerId: 'owner-a', fence: 1, phase: 'active', slotsReleased: false });
    await retention.track(tx, id, primary);
    for (const target of targets) {
      await tx.get(target);
      tx.put(target, { result: { reservationId: id, device, callId, revision: 'result-revision' } });
      await retention.track(tx, id, target);
    }
  });
  return {
    store, retention, id, targets,
    get now() { return now; }, set now(value: number) { now = value; },
  };
}

type RetentionFixture = Awaited<ReturnType<typeof setup>>;

async function acceptStop(f: RetentionFixture, target: StopTarget): Promise<StopDispatchResult> {
  return f.store.transact(async (tx) => {
    const key = costGuardKey(`CALL#${target.reservationId}`);
    const reservation = await tx.get<Record<string, unknown>>(key);
    if (!reservation || reservation.revision !== target.expectedRevision ||
        reservation.ownerId !== target.ownerId || reservation.fence !== target.fence ||
        reservation.slotsReleased !== false) return { status: 'unknown' };
    const revision = tx.put(key, { ...reservation, phase: 'stopping' });
    return { status: 'accepted', revision };
  });
}

describe('通話の削除目録と停止待ち', () => {
  it('83日の境界と利用更新・古いrevisionの競合を判定する', async () => {
    const f = await setup();
    const first = await f.retention.snapshot(f.id);
    f.now += 83 * day - 1;
    await expect(f.retention.freeze(f.id, first.revision!)).rejects.toThrow();
    f.now += 1;
    await f.store.transact((tx) => f.retention.recordUse(tx, f.id, f.now));
    await expect(f.retention.freeze(f.id, first.revision!)).rejects.toThrow();
    const updated = await f.retention.snapshot(f.id);
    f.now += 83 * day;
    await f.retention.freeze(f.id, updated.revision!);
    await f.retention.freeze(f.id, updated.revision!);
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 1, stopUnconfirmed: 1,
    });
    await expect(f.store.transact((tx) => f.retention.recordUse(tx, f.id, f.now))).rejects.toThrow();
    await expect(f.store.transact((tx) => f.retention.track(tx, f.id, costGuardKey('OP#abc')))).rejects.toThrow();
  });

  it('停止要求に失敗したら削除を進めず、再送してページ単位で再開する', async () => {
    const f = await setup(23);
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    const stop: (target: StopTarget) => Promise<StopDispatchResult> = vi.fn()
      .mockRejectedValueOnce(new Error('network')).mockImplementation((target) => acceptStop(f, target));
    await expect(f.retention.dispatchStop(f.id, stop)).rejects.toThrow();
    await expect(f.retention.deletePage(f.id, 20, 0)).rejects.toThrow();
    expect(await f.store.read(f.targets[0])).toBeDefined();
    await f.retention.dispatchStop(f.id, stop);
    await expect(f.retention.deletePage(f.id, 20, 0)).resolves.toEqual({ remaining: 4, trackedComplete: false });
    expect(await f.store.read(f.targets[0])).toBeUndefined();
    expect(await f.store.read(f.targets[20])).toBeDefined();
    await expect(f.retention.deletePage(f.id, 20, 20)).resolves.toEqual({ remaining: 0, trackedComplete: true });
    expect(await f.store.read(f.targets[22])).toBeUndefined();
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 0, stopUnconfirmed: 1,
    });
    await expect(f.retention.deletePage(f.id, 20, 20)).rejects.toThrow();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('凍結再送時に停止ゲートが欠落していれば成功扱いしない', async () => {
    const f = await setup();
    f.now += 83 * day;
    const revision = (await f.retention.snapshot(f.id)).revision!;
    await f.retention.freeze(f.id, revision);
    await f.store.transact(async (tx) => {
      await tx.get(callRetentionGateKey);
      tx.delete(callRetentionGateKey);
    });

    await expect(f.retention.freeze(f.id, revision)).rejects.toThrow();
    expect(await f.store.read(callRetentionGateKey)).toBeUndefined();
  });

  it('外部の受理応答だけでは削除を進めず、停止遷移のrevisionを要求する', async () => {
    const f = await setup();
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    const primary = costGuardKey(`CALL#${f.id}`);
    const before = await f.store.read(primary);
    const stop = vi.fn(async () => ({ status: 'accepted' as const, revision: before!.revision! }));
    await expect(f.retention.dispatchStop(f.id, stop)).rejects.toThrow();
    expect((await f.retention.snapshot(f.id)).stopDispatched).toBe(false);
    expect(await f.store.read(primary)).toMatchObject({ phase: 'active' });
    await expect(f.retention.deletePage(f.id, 1, 0)).rejects.toThrow();
  });

  it('同一目録の重複登録は重複削除せず、共有集計キーは受け付けない', async () => {
    const f = await setup(1);
    await f.store.transact((tx) => f.retention.track(tx, f.id, f.targets[0]));
    expect((await f.retention.snapshot(f.id)).count).toBe(2);
    await expect(f.store.transact((tx) =>
      f.retention.track(tx, f.id, costGuardKey('CALL_CAPACITY')))).rejects.toThrow();
    await expect(f.store.transact((tx) =>
      f.retention.track(tx, f.id, costGuardKey('TIME#abc')))).rejects.toThrow();
    await expect(f.store.transact((tx) =>
      f.retention.track(tx, f.id, costGuardKey('NOTICE#abc')))).rejects.toThrow();
  });

  it('開始マーカーは主記録から導出したキーだけを登録し、共有データを残す', async () => {
    const f = await setup();
    const digest = (value: string) => createHash('sha256').update(value).digest('hex');
    const start = costGuardKey(`START#${digest(`${device.deviceId}:${callId}`)}`);
    const other = costGuardKey(`START#${digest('other:call')}`);
    const shared = [
      costGuardKey('CALL_CAPACITY'), costGuardKey('DEVICE#abc'),
      costGuardKey('TIME#abc'), costGuardKey('NOTICE#abc'), costGuardKey('COST#abc'),
    ];
    await f.store.transact(async (tx) => {
      for (const key of [start, other, ...shared]) await tx.get(key);
      tx.put(start, { reservationId: f.id });
      tx.put(other, { reservationId: f.id });
      for (const key of shared) tx.put(key, { marker: 'shared' });
      await f.retention.track(tx, f.id, start);
    });
    await expect(f.store.transact((tx) => f.retention.track(tx, f.id, other))).rejects.toThrow();
    for (const key of shared) {
      await expect(f.store.transact((tx) => f.retention.track(tx, f.id, key))).rejects.toThrow();
    }
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    await f.retention.deletePage(f.id, 20, 0);
    expect(await f.store.read(start)).toBeUndefined();
    expect(await f.store.read(other)).toBeDefined();
    for (const key of shared) expect(await f.store.read(key)).toMatchObject({ marker: 'shared' });
  });

  it.each([
    { device: { ...device, deviceId: 'other' }, callId },
    { device: { ...device, platform: 'android' }, callId },
    { device, callId: 'other' },
  ])('同じ予約IDでも端末・通話が異なる操作結果は削除しない %#', async (owner) => {
    const f = await setup(1);
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    await f.store.transact(async (tx) => {
      await tx.get(f.targets[0]);
      tx.put(f.targets[0], { result: { reservationId: f.id, revision: 'r', ...owner } });
    });
    await expect(f.retention.deletePage(f.id, 2, 0)).rejects.toThrow();
    expect(await f.store.read(f.targets[0])).toBeDefined();
    expect((await f.retention.snapshot(f.id)).cursor).toBe(0);
  });

  it('凍結後の主記録変更を検出し、ページ削除と再実行を保留する', async () => {
    const f = await setup(2);
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    await f.retention.deletePage(f.id, 1, 0);
    const primary = costGuardKey(`CALL#${f.id}`);
    expect(await f.store.read(primary)).toBeDefined();
    await f.store.transact(async (tx) => {
      const current = await tx.get(primary);
      tx.put(primary, { ...current, phase: 'settled' });
    });
    await expect(f.retention.deletePage(f.id, 2, 1)).rejects.toThrow();
    await expect(f.retention.deletePage(f.id, 2, 1)).rejects.toThrow();
    expect(await f.store.read(f.targets[1])).toBeDefined();
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 1, stopUnconfirmed: 1,
    });
  });

  it('停止要求の結果不明は送信済みとせず再試行し、受理後も停止未確認のまま', async () => {
    const f = await setup();
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    const stop: (target: StopTarget) => Promise<StopDispatchResult> = vi.fn()
      .mockResolvedValueOnce({ status: 'unknown' }).mockImplementationOnce((target) => acceptStop(f, target));
    await expect(f.retention.dispatchStop(f.id, stop)).rejects.toThrow();
    await expect(f.retention.deletePage(f.id, 1, 0)).rejects.toThrow();
    expect((await f.retention.snapshot(f.id)).stopDispatched).toBe(false);
    await f.retention.dispatchStop(f.id, stop);
    expect(stop).toHaveBeenLastCalledWith({
      reservationId: f.id, expectedRevision: expect.any(String), ownerId: 'owner-a', fence: 1,
    });
    await f.retention.deletePage(f.id, 1, 0);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 0, stopUnconfirmed: 1,
    });
  });

  it('停止要求再送時に主記録の停止状態が変化していれば成功扱いしない', async () => {
    const f = await setup();
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    await f.store.transact(async (tx) => {
      const key = costGuardKey(`CALL#${f.id}`);
      const reservation = await tx.get(key);
      tx.put(key, { ...reservation, phase: 'active' });
    });
    const retry = vi.fn(async () => ({ status: 'accepted' as const, revision: 'unused' }));

    await expect(f.retention.dispatchStop(f.id, retry)).rejects.toThrow();
    expect(retry).not.toHaveBeenCalled();
    await expect(f.retention.deletePage(f.id, 1, 0)).rejects.toThrow();
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 1, stopUnconfirmed: 1,
    });
  });

  it('停止要求中に所有者が変われば受理済みと記録せず、削除を保留する', async () => {
    const f = await setup();
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await expect(f.retention.dispatchStop(f.id, async (target) => {
      expect(target).toMatchObject({ reservationId: f.id, ownerId: 'owner-a', fence: 1 });
      await f.store.transact(async (tx) => {
        const key = costGuardKey(`CALL#${f.id}`);
        const current = await tx.get(key);
        tx.put(key, { ...current, ownerId: 'owner-b', fence: 2 });
      });
      return { status: 'accepted', revision: 'stale-revision' };
    })).rejects.toThrow();
    expect((await f.retention.snapshot(f.id)).stopDispatched).toBe(false);
    await expect(f.retention.deletePage(f.id, 1, 0)).rejects.toThrow();
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 1, stopUnconfirmed: 1,
    });
  });

  it('ページ確定の応答喪失後、同じカーソルの再送は次ページを削除しない', async () => {
    const f = await setup(2);
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    const lostResponse: GuardStore = {
      read: (key) => f.store.read(key),
      transact: async (action) => {
        await f.store.transact(action);
        throw new Error('response lost');
      },
    };
    await expect(new CostGuardCallRetention(lostResponse, () => f.now).deletePage(f.id, 1, 0)).rejects.toThrow();
    await expect(f.retention.deletePage(f.id, 1, 0)).rejects.toThrow();
    expect(await f.store.read(f.targets[1])).toBeDefined();
    expect((await f.retention.snapshot(f.id)).cursor).toBe(1);
    await expect(f.retention.deletePage(f.id, 2, 1)).resolves.toEqual({ remaining: 0, trackedComplete: true });
  });

  it('削除読取後に主記録が変化した場合は競合後の再判定で保留する', async () => {
    const f = await setup(1);
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    let injected = false;
    const racing: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: { pk: string; sk: string }) => {
          const value = await tx.get<T>(key);
          if (!injected && key.pk === f.targets[0].pk) {
            injected = true;
            await f.store.transact(async (other) => {
              const primary = costGuardKey(`CALL#${f.id}`);
              const current = await other.get(primary);
              other.put(primary, { ...current, phase: 'stopping' });
            });
          }
          return value;
        },
      })),
    };
    await expect(new CostGuardCallRetention(racing, () => f.now).deletePage(f.id, 2, 0)).rejects.toThrow();
    expect(await f.store.read(f.targets[0])).toBeDefined();
    expect((await f.retention.snapshot(f.id)).cursor).toBe(0);
  });

  it('目録外の凍結後書込みは試作から防げず、目録内の完了に限る', async () => {
    const f = await setup();
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    const untracked = costGuardKey(`OP#${'f'.repeat(64)}`);
    await f.store.transact(async (tx) => {
      await tx.get(untracked);
      tx.put(untracked, { result: { reservationId: f.id, device, callId, revision: 'r' } });
    });
    await expect(f.retention.deletePage(f.id, 1, 0)).resolves.toEqual({ remaining: 0, trackedComplete: true });
    expect(await f.store.read(untracked)).toBeDefined();
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({ blocked: true, stopUnconfirmed: 1 });
  });

  it('凍結と利用の競合で古い証拠による削除を認めない', async () => {
    const f = await setup();
    f.now += 83 * day;
    const revision = (await f.retention.snapshot(f.id)).revision!;
    const outcomes = await Promise.allSettled([
      f.store.transact((tx) => f.retention.recordUse(tx, f.id, f.now)),
      f.retention.freeze(f.id, revision),
    ]);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const meta = await f.retention.snapshot(f.id);
    expect(meta.phase === 'frozen' || meta.lastUseAtMs === f.now).toBe(true);
  });

  it.each([
    { phase: 'settled', slotsReleased: true },
    { phase: 'pendingSettlement', slotsReleased: true },
    { phase: 'pendingSettlement', slotsReleased: false, settlementHold: { reason: 'MONTH_BOUNDARY_EVIDENCE_REQUIRED' } },
    { phase: 'unknown', slotsReleased: false },
    { phase: 'active' },
  ])('停止未確認の未精算と特定できない主記録は凍結しない %#', async (state) => {
    const f = await setup();
    await f.store.transact(async (tx) => {
      const key = costGuardKey(`CALL#${f.id}`);
      await tx.get(key);
      tx.put(key, { reservationId: f.id, device, callId, ...state });
    });
    f.now += 83 * day;
    await expect(f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!)).rejects.toThrow();
    expect(await f.store.read(callRetentionGateKey)).toBeUndefined();
  });

  it('重複目録の読取中に凍結されたら競合を再判定する', async () => {
    const f = await setup(1);
    f.now += 83 * day;
    const revision = (await f.retention.snapshot(f.id)).revision!;
    let injected = false;
    const racing: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: { pk: string; sk: string }) => {
          const value = await tx.get<T>(key);
          if (!injected && key.pk.includes('RETENTION_INDEX#')) {
            injected = true;
            await f.retention.freeze(f.id, revision);
          }
          return value;
        },
      })),
    };
    const retention = new CostGuardCallRetention(racing, () => f.now);
    await expect(racing.transact((tx) => retention.track(tx, f.id, f.targets[0]))).rejects.toThrow();
    expect((await f.retention.snapshot(f.id)).phase).toBe('frozen');
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({ deletionPending: 1, stopUnconfirmed: 1 });
  });

  it('凍結の重複確認中に目録が消えた場合は成功扱いしない', async () => {
    const f = await setup();
    f.now += 83 * day;
    const revision = (await f.retention.snapshot(f.id)).revision!;
    await f.retention.freeze(f.id, revision);
    let injected = false;
    const racing: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: { pk: string; sk: string }) => {
          const value = await tx.get<T>(key);
          if (!injected && key.pk.includes('RETENTION#')) {
            injected = true;
            await f.store.transact(async (other) => {
              await other.get(key);
              other.delete(key);
            });
          }
          return value;
        },
      })),
    };
    await expect(new CostGuardCallRetention(racing, () => f.now).freeze(f.id, revision)).rejects.toThrow();
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({ blocked: true, stopUnconfirmed: 1 });
  });

  it('ページ内の削除失敗は全件を保留し、再実行で完了する', async () => {
    const f = await setup(2);
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    const failing: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        delete: (key) => {
          if (key.pk === f.targets[1].pk) throw new Error('delete failed');
          tx.delete(key);
        },
      })),
    };
    const interrupted = new CostGuardCallRetention(failing, () => f.now);
    await expect(interrupted.deletePage(f.id, 3, 0)).rejects.toThrow();
    expect(await f.store.read(f.targets[0])).toBeDefined();
    expect((await f.retention.snapshot(f.id)).cursor).toBe(0);
    await expect(f.retention.deletePage(f.id, 3, 0)).resolves.toEqual({ remaining: 0, trackedComplete: true });
  });

  it('目録がない旧記録を推測して削除しない', async () => {
    const f = await setup();
    await expect(f.retention.snapshot('legacy')).rejects.toThrow();
    await expect(f.retention.freeze('legacy', 'revision')).rejects.toThrow();
    expect(await f.store.read(callRetentionGateKey)).toBeUndefined();
  });

  it('所有予約が変化した記録を削除しない', async () => {
    const f = await setup(1);
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    await f.store.transact(async (tx) => {
      await tx.get(f.targets[0]);
      tx.put(f.targets[0], { result: { reservationId: 'other' } });
    });
    await expect(f.retention.deletePage(f.id, 2, 0)).rejects.toThrow();
    expect(await f.store.read(f.targets[0])).toBeDefined();
    expect((await f.retention.snapshot(f.id)).cursor).toBe(0);
  });

  it('目録内の記録が消失した場合はTTLによる消失と判断せず保留する', async () => {
    const f = await setup(1);
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    await f.store.transact(async (tx) => {
      await tx.get(f.targets[0]);
      tx.delete(f.targets[0]);
    });
    await expect(f.retention.deletePage(f.id, 2, 0)).rejects.toThrow();
    expect((await f.retention.snapshot(f.id)).cursor).toBe(0);
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 1, stopUnconfirmed: 1,
    });
  });

  it('停止要求送信後の保存失敗では停止送信済みとせず再送する', async () => {
    const f = await setup();
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    const failing: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        put: () => { throw new Error('write failed'); },
      })),
    };
    const stop: (target: StopTarget) => Promise<StopDispatchResult> =
      vi.fn((target) => acceptStop(f, target));
    await expect(new CostGuardCallRetention(failing, () => f.now).dispatchStop(f.id, stop)).rejects.toThrow();
    expect((await f.retention.snapshot(f.id)).stopDispatched).toBe(false);
    await expect(f.retention.deletePage(f.id, 1, 0)).rejects.toThrow();
    await f.retention.dispatchStop(f.id, stop);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({ blocked: true, stopUnconfirmed: 1 });
  });

  it('同時凍結の再送で停止未確認を二重計上しない', async () => {
    const f = await setup();
    f.now += 83 * day;
    const revision = (await f.retention.snapshot(f.id)).revision!;
    await Promise.all([f.retention.freeze(f.id, revision), f.retention.freeze(f.id, revision)]);
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 1, stopUnconfirmed: 1,
    });
  });

  it('最終削除の応答喪失後は個別完了と推測せず停止を維持する', async () => {
    const f = await setup();
    f.now += 83 * day;
    await f.retention.freeze(f.id, (await f.retention.snapshot(f.id)).revision!);
    await f.retention.dispatchStop(f.id, (target) => acceptStop(f, target));
    const lostResponse: GuardStore = {
      read: (key) => f.store.read(key),
      transact: async (action) => {
        await f.store.transact(action);
        throw new Error('response lost');
      },
    };
    await expect(new CostGuardCallRetention(lostResponse, () => f.now).deletePage(f.id, 1, 0)).rejects.toThrow();
    await expect(f.retention.deletePage(f.id, 1, 0)).rejects.toThrow();
    expect(await f.store.read(callRetentionGateKey)).toMatchObject({
      blocked: true, deletionPending: 0, stopUnconfirmed: 1,
    });
  });

  it('DynamoDB 削除は読取時のrevisionを条件にする', async () => {
    let write: TransactWriteCommand | undefined;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: { pk: 'key', sk: 'STATE', revision: 'v1' } };
      if (command instanceof TransactWriteCommand) write = command;
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    await store.transact(async (tx) => {
      const key = { pk: 'key', sk: 'STATE' };
      await tx.get(key);
      tx.delete(key);
    });
    expect(write?.input.TransactItems).toMatchObject([{
      Delete: {
        Key: { pk: 'key', sk: 'STATE' },
        ConditionExpression: 'attribute_exists(#pk) AND #revision = :revision',
        ExpressionAttributeValues: { ':revision': 'v1' },
      },
    }]);
  });
});
