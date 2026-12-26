import { describe, expect, it, vi } from 'vitest';
import { CostGuardAccounting } from '../src/integrations/cost-guard-accounting.js';
import { costGuardKey, type GuardCostLedger } from '../src/integrations/cost-guard-ledger.js';
import { CostGuardNotifications } from '../src/integrations/cost-guard-notifications.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { MemoryCostGuardStore, type GuardKey, type GuardStore } from '../src/repositories/cost-guard-store.js';

function fixture(now = Date.UTC(2026, 11, 4, 12)) {
  const store = new MemoryCostGuardStore();
  const notifications = new CostGuardNotifications(store, { send: vi.fn(async () => {}) }, () => now);
  const accounting = new CostGuardAccounting(
    store, new CostGuardSwitches(store, () => now), notifications, async () => 60_000_000_000, () => now,
  );
  return { store, notifications, accounting };
}

describe('日次報告の当月基盤費証拠', () => {
  it('月初から前日までに未計上日があれば拒否し、計上後に再試行できる', async () => {
    const f = fixture();
    await f.accounting.recordBaseDay('2026-12-01');
    await f.accounting.recordBaseDay('2026-12-03');
    await expect(f.accounting.dailyReport('2026-12-03')).rejects.toThrow();
    expect(await f.notifications.deliveryStatus('daily:2026-12-03')).toBeUndefined();
    await f.accounting.recordBaseDay('2026-12-02');
    await expect(f.accounting.dailyReport('2026-12-03')).resolves.toBeUndefined();
  });

  it.each(['marker', 'day', 'overstatedDay', 'heldDay', 'month', 'heldMonth'])(
    '前日以外の計上証拠または当月累計が不整合なら拒否する: %s', async (failure) => {
      const f = fixture();
      for (const day of ['01', '02', '03']) await f.accounting.recordBaseDay(`2026-12-${day}`);
      const key = costGuardKey(failure === 'marker' ? 'BASE_DAY#2026-12-01' :
        failure === 'month' || failure === 'heldMonth' ? 'COST#MONTH#2026-12' : 'COST#DAY#2026-12-01');
      await f.store.transact(async (tx) => {
        const value = await tx.get<GuardCostLedger>(key);
        if (failure === 'marker') {
          tx.put(key, { amount: 0 });
        } else {
          if (!value) throw new Error('missing ledger');
          const used = failure === 'overstatedDay' ? value.pools.base.used + 1 :
            failure === 'heldDay' || failure === 'heldMonth' ? value.pools.base.used : 0;
          const held = failure === 'heldDay' || failure === 'heldMonth' ? 1 : 0;
          tx.put(key, { ...value, pools: { ...value.pools, base: { used, held } } });
        }
      });
      await expect(f.accounting.dailyReport('2026-12-03')).rejects.toThrow();
      expect(await f.notifications.deliveryStatus('daily:2026-12-03')).toBeUndefined();
    },
  );

  it('記録が欠落しても日別台帳に基盤費があれば再計上しない', async () => {
    const f = fixture();
    await f.accounting.recordBaseDay('2026-12-01');
    const dayKey = costGuardKey('COST#DAY#2026-12-01');
    const before = await f.store.read<GuardCostLedger>(dayKey);
    const store: GuardStore = {
      read: (key) => f.store.read(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const value = await tx.get<T>(key);
          return key.pk === costGuardKey('BASE_DAY#2026-12-01').pk ? undefined : value;
        },
      })),
    };
    const accounting = new CostGuardAccounting(
      store, new CostGuardSwitches(store), f.notifications, async () => 60_000_000_000,
      () => Date.UTC(2026, 11, 4, 12),
    );
    await expect(accounting.recordBaseDay('2026-12-01')).rejects.toThrow();
    expect(await f.store.read(dayKey)).toEqual(before);
  });

  it('過去の報告日でも実行日時点の当月前日までを確認する', async () => {
    const f = fixture();
    for (const day of ['2026-11-30', '2026-12-01', '2026-12-02']) {
      await f.accounting.recordBaseDay(day);
    }
    await expect(f.accounting.dailyReport('2026-11-30')).rejects.toThrow();
    await f.accounting.recordBaseDay('2026-12-03');
    await expect(f.accounting.dailyReport('2026-11-30')).resolves.toBeUndefined();
  });

  it('閏年の2月は28日までの証拠で29日に前日分を報告できる', async () => {
    const f = fixture(Date.UTC(2028, 1, 29, 12));
    for (let day = 1; day <= 28; day++) {
      await f.accounting.recordBaseDay(`2028-02-${String(day).padStart(2, '0')}`);
    }
    await expect(f.accounting.dailyReport('2028-02-28')).resolves.toBeUndefined();
  });
});
