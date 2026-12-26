import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { CostGuardAccounting } from '../src/integrations/cost-guard-accounting.js';
import { costGuardKey, type GuardCostLedger } from '../src/integrations/cost-guard-ledger.js';
import { CostGuardNotifications, type GuardNoticeSender } from '../src/integrations/cost-guard-notifications.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import {
  DynamoCostGuardStore, MemoryCostGuardStore, type GuardKey, type GuardStore,
} from '../src/repositories/cost-guard-store.js';

const day = '2026-12-01';
const noticeId = `daily:${day}`;
const baseKey = costGuardKey(`BASE_DAY#${day}`);

function fixture() {
  let now = Date.UTC(2026, 11, 2, 12);
  const memory = new MemoryCostGuardStore();
  const send = vi.fn<GuardNoticeSender['send']>(async () => {});
  const limit = vi.fn(async () => 60_000_000_000);
  const switches = new CostGuardSwitches(memory, () => now);
  const notifications = new CostGuardNotifications(memory, { send }, () => now);
  const accounting = (store: GuardStore = memory) =>
    new CostGuardAccounting(store, switches, notifications, limit, () => now);
  return {
    memory, send, limit, notifications, accounting,
    get now() { return now; },
    set now(value: number) { now = value; },
  };
}

async function prepare(accounting: CostGuardAccounting): Promise<void> {
  await accounting.recordBaseDay(day);
  await accounting.dailyReport(day);
}

describe('日次原価計上と報告のローカル再試行', () => {
  it('報告失敗後は基盤費を重複計上せず同じ日を再試行できる', async () => {
    const f = fixture();
    f.limit.mockRejectedValueOnce(new Error('unavailable'));
    await expect(prepare(f.accounting())).rejects.toThrow();
    const before = await f.memory.read<GuardCostLedger>(costGuardKey(`COST#DAY#${day}`));
    expect(await f.notifications.deliveryStatus(noticeId)).toBeUndefined();
    await prepare(f.accounting());
    await prepare(f.accounting());
    expect(await f.memory.read(costGuardKey(`COST#DAY#${day}`))).toEqual(before);
    expect(await f.notifications.deliveryStatus(noticeId)).toMatchObject({ email: { delivered: false } });
    expect(f.send).not.toHaveBeenCalled();
  });

  it.each(['BASE_DAY#', 'NOTICE#'])('確定応答喪失後の再試行で基盤費と通知を重複させない: %s', async (part) => {
    const f = fixture();
    let injected = false;
    const lostResponse: GuardStore = {
      read: (key) => f.memory.read(key),
      transact: async (action) => {
        let matched = false;
        const result = await f.memory.transact((tx) => action({
          ...tx,
          put: (key, value, revision) => {
            if (key.pk.startsWith(`COST_GUARD#${part}`)) matched = true;
            return tx.put(key, value, revision);
          },
        }));
        if (matched && !injected) {
          injected = true;
          throw new Error('response lost');
        }
        return result;
      },
    };
    const notifications = new CostGuardNotifications(lostResponse, { send: f.send }, () => f.now);
    const accounting = new CostGuardAccounting(
      lostResponse, new CostGuardSwitches(lostResponse, () => f.now), notifications, f.limit, () => f.now,
    );
    await expect(prepare(accounting)).rejects.toThrow();
    const before = await f.memory.read<GuardCostLedger>(costGuardKey(`COST#DAY#${day}`));
    await prepare(accounting);
    expect(await f.memory.read(costGuardKey(`COST#DAY#${day}`))).toEqual(before);
    await notifications.deliver(noticeId);
    await notifications.deliver(noticeId);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0][2]).toBe(`${noticeId}:email`);
  });

  it('配信失敗は成功扱いせず同じ配送IDで再試行できる', async () => {
    const f = fixture();
    await prepare(f.accounting());
    f.send.mockRejectedValueOnce(new Error('delivery failed'));
    await expect(f.notifications.deliver(noticeId)).rejects.toThrow();
    expect(await f.notifications.deliveryStatus(noticeId))
      .toMatchObject({ email: { delivered: false, attempts: 1 } });
    f.now += 60_000;
    await f.notifications.deliver(noticeId);
    expect(f.send.mock.calls.map((call) => call[2])).toEqual([`${noticeId}:email`, `${noticeId}:email`]);
    expect(await f.notifications.deliveryStatus(noticeId))
      .toMatchObject({ email: { delivered: true, attempts: 2 } });
  });

  it('既存計上記録の読取直後に変更されたら競合を再判定して失敗を返す', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    let injected = false;
    let reads = 0;
    const racing: GuardStore = {
      read: (key) => f.memory.read(key),
      transact: (action) => f.memory.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const value = await tx.get<T>(key);
          if (key.pk === baseKey.pk) {
            reads++;
            if (!injected) {
              injected = true;
              await f.memory.transact(async (other) => {
                await other.get(baseKey);
                other.put(baseKey, { amount: 0 });
              });
            }
          }
          return value;
        },
      })),
    };
    await expect(prepare(f.accounting(racing))).rejects.toThrow();
    expect(reads).toBeGreaterThan(1);
    expect(await f.notifications.deliveryStatus(noticeId)).toBeUndefined();
  });

  it('報告証拠と通知作成の間の台帳競合は再読込し、確定時点の金額を通知に記録する', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    const dailyKey = costGuardKey(`COST#DAY#${day}`);
    let injected = false;
    const racing: GuardStore = {
      read: <T extends object>(key: GuardKey) => f.memory.read<T>(key),
      transact: (action) => f.memory.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const value = await tx.get<T>(key);
          if (key.pk === dailyKey.pk && !injected) {
            injected = true;
            await f.memory.transact(async (other) => {
              const ledger = await other.get<GuardCostLedger>(dailyKey);
              if (!ledger?.pools.free) throw new Error('missing daily ledger');
              other.put(dailyKey, {
                ...ledger,
                pools: {
                  ...ledger.pools,
                  free: { ...ledger.pools.free, used: ledger.pools.free.used + 1 },
                },
              });
            });
          }
          return value;
        },
      })),
    };
    const notifications = new CostGuardNotifications(racing, { send: f.send }, () => f.now);
    const accounting = new CostGuardAccounting(
      racing, new CostGuardSwitches(racing, () => f.now), notifications, f.limit, () => f.now,
    );

    await accounting.dailyReport(day);
    await notifications.deliver(noticeId);

    expect(f.send.mock.calls[0]?.[1].values.freeMicroyen).toBe(1);
    expect(f.send).toHaveBeenCalledOnce();
  });

  it('DynamoDB模擬でも既存計上の再送時にrevision条件を確定する', async () => {
    let write: TransactWriteCommand | undefined;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: { ...baseKey, amount: 322_580_645, revision: 'r1' } };
      if (command instanceof TransactWriteCommand) write = command;
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    const f = fixture();
    await expect(f.accounting(store).recordBaseDay(day)).resolves.toBe(322_580_645);
    expect(write?.input.TransactItems).toMatchObject([{
      ConditionCheck: {
        Key: baseKey,
        ConditionExpression: 'attribute_exists(#pk) AND #revision = :revision',
        ExpressionAttributeValues: { ':revision': 'r1' },
      },
    }]);
  });
});
