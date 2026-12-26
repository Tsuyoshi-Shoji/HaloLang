import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  LocalActivityTransactionSimulation, localActivityFenceKey, localActivityKeyGenerationKey,
  type LocalActivityAnchor, type LocalVerifiedActivityPermit,
} from '../src/integrations/cost-guard-activity-transaction-local.js';
import { adminActivityRetention, CostGuardAdminActivity, salesActivityKey } from '../src/integrations/cost-guard-admin-activity.js';
import { guardFingerprint } from '../src/integrations/cost-guard-ledger.js';
import {
  DynamoCostGuardStore, MemoryCostGuardStore, type GuardKey, type GuardStore, type GuardTransaction,
} from '../src/repositories/cost-guard-store.js';

const anchorKey = { pk: 'SALES_ACTIVITY_ANCHOR_TEST', sk: 'CURRENT' };
const anchor: LocalActivityAnchor = {
  read: (tx) => tx.get(anchorKey),
  advance: (tx, current, next) => { tx.put(anchorKey, { epoch: current.epoch, counter: next }); },
};
const day = 86_400_000;

async function setup() {
  const store = new MemoryCostGuardStore();
  await store.transact(async (tx) => {
    for (const key of [localActivityFenceKey, anchorKey, localActivityKeyGenerationKey]) await tx.get(key);
    tx.put(localActivityFenceKey, { epoch: 'epoch-a', counter: 0 });
    tx.put(anchorKey, { epoch: 'epoch-a', counter: 0 });
    tx.put(localActivityKeyGenerationKey, { state: 'active', generation: 'key-a' });
  });
  let now: number | undefined = 1_000;
  const permit = (overrides: Partial<LocalVerifiedActivityPermit> = {}): LocalVerifiedActivityPermit => ({
    actor: 'admin-a', operationId: 'operation-a', epoch: 'epoch-a', expectedCounter: 0,
    keyGeneration: 'key-a', confirmedAtMs: 1_000, issuedAtMs: 1_000,
    expiresAtMs: 1_000 + 30 * day, ...overrides,
  });
  const create = (p: LocalVerifiedActivityPermit, selected: GuardStore = store) =>
    new LocalActivityTransactionSimulation(selected, { verify: async () => p }, { now: () => now }, anchor);
  return {
    store, permit, create,
    get now() { return now; }, set now(value: number | undefined) { now = value; },
  };
}

describe('GuardStore を使用した共通フェンスの模擬トランザクション', () => {
  it('確定と再送で一度だけフェンスと活動を更新し24時間後も再確定しない', async () => {
    const f = await setup();
    const candidate = f.create(f.permit());
    expect(await candidate.confirm('auth', 'permit')).toBe('recorded');
    const activity = await f.store.read(salesActivityKey);
    expect(await candidate.confirm('auth', 'permit')).toBe('replayed');
    expect(await f.store.read(salesActivityKey)).toEqual(activity);
    expect(await f.store.read(localActivityFenceKey)).toMatchObject({ epoch: 'epoch-a', counter: 1 });
    expect(await f.store.read(anchorKey)).toMatchObject({ epoch: 'epoch-a', counter: 1 });
    f.now = 1_000 + day;
    await f.store.transact(async (tx) => {
      const key = { pk: 'SALES_ADMIN_ACTIVITY_OP', sk: 'operation-a' };
      await tx.get(key);
      tx.delete(key);
    });
    await expect(candidate.confirm('auth', 'permit')).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await f.store.read(salesActivityKey)).toEqual(activity);
  });

  it('操作記録を残したフェンスと模擬アンカーの同時巻戻りを再送成功としない', async () => {
    const f = await setup();
    const candidate = f.create(f.permit());
    await candidate.confirm('auth', 'permit');
    const activity = await f.store.read(salesActivityKey);
    await f.store.transact(async (tx) => {
      for (const key of [localActivityFenceKey, anchorKey]) {
        await tx.get(key);
        tx.put(key, { epoch: 'epoch-a', counter: 0 });
      }
    });
    await expect(candidate.confirm('auth', 'permit'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.store.read(salesActivityKey)).toEqual(activity);
  });

  it('後続の正常な活動後も以前の操作を再送できる', async () => {
    const f = await setup();
    const first = f.create(f.permit());
    await first.confirm('auth', 'permit');
    f.now = 2_000;
    await f.create(f.permit({
      operationId: 'operation-b', expectedCounter: 1, confirmedAtMs: 2_000, issuedAtMs: 2_000,
    })).confirm('auth', 'permit');
    expect(await first.confirm('auth', 'permit')).toBe('replayed');
    expect(await f.store.read(localActivityFenceKey)).toMatchObject({ counter: 2 });
  });

  it('同時操作は一方だけ成功し古い確認時刻の後着も拒否する', async () => {
    const f = await setup();
    const first = f.create(f.permit());
    const second = f.create(f.permit({ actor: 'admin-b', operationId: 'operation-b' }));
    const results = await Promise.allSettled([first.confirm('auth', 'permit'), second.confirm('auth', 'permit')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    f.now = 2_000;
    const stale = f.create(f.permit({ operationId: 'operation-c', expectedCounter: 1, confirmedAtMs: 999 }));
    await expect(stale.confirm('auth', 'permit')).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await f.store.read(salesActivityKey)).toMatchObject({ lastActivityAtMs: 1_000 });
  });

  it('フェンス欠落・巻戻り・鍵失効・時計不明は活動更新を拒否する', async () => {
    for (const failure of ['missing', 'rollback', 'key', 'clock', 'signature'] as const) {
      const f = await setup();
      if (failure === 'missing' || failure === 'rollback' || failure === 'key') {
        await f.store.transact(async (tx) => {
          const key = failure === 'key' ? localActivityKeyGenerationKey : localActivityFenceKey;
          await tx.get(key);
          if (failure === 'missing') tx.delete(key);
          if (failure === 'rollback') tx.put(key, { epoch: 'epoch-a', counter: 1 });
          if (failure === 'key') tx.put(key, { state: 'revoked', generation: 'key-a' });
        });
      }
      if (failure === 'clock') f.now = undefined;
      const candidate = failure === 'signature'
        ? new LocalActivityTransactionSimulation(f.store, { verify: async () => { throw new Error('invalid'); } },
          { now: () => f.now }, anchor)
        : f.create(f.permit());
      await expect(candidate.confirm('auth', 'permit')).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      expect(await f.store.read(salesActivityKey)).toBeUndefined();
    }
  });

  it.each([false, true])('競合再試行で時計を再取得し期限を再評価する（期限切れ: %s）', async (expired) => {
    const f = await setup();
    let injected = false;
    const audits: GuardKey[] = [];
    const retryStore: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const value = await tx.get<T>(key);
          if (!injected && key.pk === 'AUDIT#sales-activity') {
            injected = true;
            f.now = expired ? 2_000 : 1_500;
            await f.store.transact(async (other) => {
              await other.get(localActivityKeyGenerationKey);
              other.put(localActivityKeyGenerationKey, { state: 'active', generation: 'key-a' });
            });
          }
          return value;
        },
        put: (key, value, revision) => {
          if (key.pk === 'AUDIT#sales-activity') audits.push(key);
          return tx.put(key, value, revision);
        },
      } as GuardTransaction)),
    };
    const verifier = vi.fn(async () => f.permit({ expiresAtMs: 2_000 }));
    const candidate = new LocalActivityTransactionSimulation(retryStore, { verify: verifier }, { now: () => f.now }, anchor);
    if (expired) {
      await expect(candidate.confirm('auth', 'permit')).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      expect(await f.store.read(salesActivityKey)).toBeUndefined();
    } else {
      expect(await candidate.confirm('auth', 'permit')).toBe('recorded');
      const operation = await f.store.read<{ expiresAtMs: number }>({ pk: 'SALES_ADMIN_ACTIVITY_OP', sk: 'operation-a' });
      expect(operation?.expiresAtMs).toBe(1_500 + day);
      expect(audits).toHaveLength(2);
      expect(audits[0]).toEqual(audits[1]);
      expect(await f.store.read(audits[0])).toBeDefined();
    }
    expect(verifier).toHaveBeenCalledOnce();
  });

  it('再送の読取中に鍵が失効した場合は条件競合を経て拒否する', async () => {
    const f = await setup();
    const p = f.permit();
    await f.create(p).confirm('auth', 'permit');
    let injected = false;
    const racing: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const value = await tx.get<T>(key);
          if (!injected && key.pk === 'SALES_ADMIN_ACTIVITY_OP') {
            injected = true;
            await f.store.transact(async (other) => {
              await other.get(localActivityKeyGenerationKey);
              other.put(localActivityKeyGenerationKey, { state: 'revoked', generation: 'key-a' });
            });
          }
          return value;
        },
      } as GuardTransaction)),
    };
    await expect(f.create(p, racing).confirm('auth', 'permit'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.store.read(salesActivityKey)).toMatchObject({ lastActivityAtMs: 1_000 });
  });

  it('読取後のアンカー変更は再試行時に不一致として拒否する', async () => {
    const f = await setup();
    let injected = false;
    const racing: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const value = await tx.get<T>(key);
          if (!injected && key.pk === 'AUDIT#sales-activity') {
            injected = true;
            await f.store.transact(async (other) => {
              await other.get(anchorKey);
              other.put(anchorKey, { epoch: 'epoch-a', counter: 1 });
            });
          }
          return value;
        },
      } as GuardTransaction)),
    };
    await expect(f.create(f.permit(), racing).confirm('auth', 'permit'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.store.read(salesActivityKey)).toBeUndefined();
  });

  it('DynamoDB 模擬でフェンス・活動・操作・監査・鍵条件を一括送信する', async () => {
    const transactions: TransactWriteCommand[] = [];
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand) {
        const key = command.input.Key as GuardKey;
        if (key.pk === localActivityFenceKey.pk || key.pk === anchorKey.pk) {
          return { Item: { ...key, epoch: 'epoch-a', counter: 0, revision: 'r1' } };
        }
        if (key.pk === localActivityKeyGenerationKey.pk) {
          return { Item: { ...key, state: 'active', generation: 'key-a', revision: 'r2' } };
        }
        return {};
      }
      if (command instanceof TransactWriteCommand) transactions.push(command);
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    const f = await setup();
    const candidate = f.create(f.permit(), store);
    expect(await candidate.confirm('auth', 'permit')).toBe('recorded');
    expect(transactions).toHaveLength(1);
    const items = transactions[0].input.TransactItems!;
    expect(items).toHaveLength(6);
    for (const pk of [localActivityFenceKey.pk, anchorKey.pk, salesActivityKey.pk,
      'SALES_ADMIN_ACTIVITY_OP', 'AUDIT#sales-activity']) {
      expect(items.some((item) => item.Put?.Item?.pk === pk)).toBe(true);
    }
    const keyCheck = items.find((item) => item.ConditionCheck?.Key?.pk === localActivityKeyGenerationKey.pk);
    expect(keyCheck?.ConditionCheck).toMatchObject({
      ExpressionAttributeValues: { ':revision': 'r2', ':state': 'active', ':generation': 'key-a' },
    });
    const fencePut = items.find((item) => item.Put?.Item?.pk === localActivityFenceKey.pk)?.Put;
    expect(fencePut?.ExpressionAttributeValues).toMatchObject({
      ':revision': 'r1', ':epoch': 'epoch-a', ':counter': 0,
    });
    const fence = fencePut?.Item;
    expect(fence).toMatchObject({ epoch: 'epoch-a', counter: 1 });
    expect(fence).not.toHaveProperty('actor');
    expect(fence).not.toHaveProperty('operationId');
  });

  it('確定直前の時計進行はDynamoDB模擬で防げず、実経路は固定拒否のまま', async () => {
    const f = await setup();
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand) {
        const key = command.input.Key as GuardKey;
        if (key.pk === localActivityFenceKey.pk || key.pk === anchorKey.pk) {
          return { Item: { ...key, epoch: 'epoch-a', counter: 0, revision: 'r1' } };
        }
        if (key.pk === localActivityKeyGenerationKey.pk) {
          return { Item: { ...key, state: 'active', generation: 'key-a', revision: 'r2' } };
        }
      }
      if (command instanceof TransactWriteCommand) f.now = 2_000;
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    const candidate = f.create(f.permit({ expiresAtMs: 2_000 }), store);
    expect(await candidate.confirm('auth', 'permit')).toBe('recorded');
    expect(f.now).toBe(2_000);
    const guarded = new CostGuardAdminActivity(
      f.store, async () => '11111111-1111-4111-8111-111111111111', () => f.now!,
    );
    await expect(guarded.recordMonitoringConfirmation(
      'header.payload.signature', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    )).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(await f.store.read(salesActivityKey)).toBeUndefined();
  });

  it('再送のDynamoDB模擬は全条件を確認し、無変更の書込みも行わない', async () => {
    const f = await setup();
    const permit = f.permit();
    const retention = adminActivityRetention(1_000);
    const transactions: TransactWriteCommand[] = [];
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand) {
        const key = command.input.Key as GuardKey;
        if (key.pk === localActivityFenceKey.pk || key.pk === anchorKey.pk) {
          return { Item: { ...key, epoch: 'epoch-a', counter: 1, revision: 'r1' } };
        }
        if (key.pk === localActivityKeyGenerationKey.pk) {
          return { Item: { ...key, state: 'active', generation: 'key-a', revision: 'r2' } };
        }
        if (key.pk === salesActivityKey.pk) {
          return { Item: { ...key, lastActivityAtMs: 1_000, revision: 'r3' } };
        }
        if (key.pk === 'SALES_ADMIN_ACTIVITY_OP') {
          return { Item: {
            ...key, fingerprint: guardFingerprint(permit), expiresAtMs: retention.operationExpiresAtMs,
            ttlAt: retention.operationTtlAt, revision: 'r4',
          } };
        }
      }
      if (command instanceof TransactWriteCommand) transactions.push(command);
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    expect(await f.create(permit, store).confirm('auth', 'permit')).toBe('replayed');
    const items = transactions[0].input.TransactItems!;
    expect(items).toHaveLength(5);
    expect(items.every((item) => item.ConditionCheck && !item.Put && !item.Update && !item.Delete)).toBe(true);
  });
});
