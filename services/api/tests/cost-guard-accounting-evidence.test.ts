import { describe, expect, it, vi } from 'vitest';
import { CostGuardAccounting } from '../src/integrations/cost-guard-accounting.js';
import { costGuardKey, type GuardCostLedger } from '../src/integrations/cost-guard-ledger.js';
import { CostGuardNotifications } from '../src/integrations/cost-guard-notifications.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

function fixture(now = Date.UTC(2026, 11, 2, 12)) {
  const store = new MemoryCostGuardStore();
  const send = vi.fn(async () => {});
  const notifications = new CostGuardNotifications(store, { send }, () => now);
  const accounting = new CostGuardAccounting(
    store, new CostGuardSwitches(store, () => now), notifications, async () => 60_000_000_000, () => now,
  );
  return { store, send, notifications, accounting };
}

describe('日次原価報告の基盤費証拠', () => {
  it('前日の台帳と計上記録がなければゼロ円の報告を作らない', async () => {
    const f = fixture();
    await expect(f.accounting.dailyReport('2026-12-01')).rejects.toThrow();
    expect(await f.notifications.deliveryStatus('daily:2026-12-01')).toBeUndefined();
    expect(f.send).not.toHaveBeenCalled();
  });

  it.each(['marker', 'day', 'month'] as const)('計上記録・日別・月別の不整合を報告しない: %s', async (failure) => {
    const f = fixture();
    await f.accounting.recordBaseDay('2026-12-01');
    const key = costGuardKey(failure === 'marker' ? 'BASE_DAY#2026-12-01' :
      failure === 'day' ? 'COST#DAY#2026-12-01' : 'COST#MONTH#2026-12');
    await f.store.transact(async (tx) => {
      if (failure === 'marker') {
        await tx.get(key);
        tx.put(key, { amount: 0 });
      } else {
        const ledger = await tx.get<GuardCostLedger>(key);
        tx.put(key, { ...ledger, pools: { ...ledger!.pools, base: { used: 0, held: 0 } } });
      }
    });
    await expect(f.accounting.dailyReport('2026-12-01')).rejects.toThrow();
    expect(await f.notifications.deliveryStatus('daily:2026-12-01')).toBeUndefined();
    expect(f.send).not.toHaveBeenCalled();
  });

  it('月初は当月の台帳がなければ報告を保留し、計上後に再試行する', async () => {
    const f = fixture(Date.UTC(2026, 11, 31, 16));
    await f.accounting.recordBaseDay('2026-12-31');
    await expect(f.accounting.dailyReport('2026-12-31')).rejects.toThrow();
    expect(await f.notifications.deliveryStatus('daily:2026-12-31')).toBeUndefined();
    await f.accounting.recordBaseDay('2027-01-01');
    await f.accounting.dailyReport('2026-12-31');
    expect(await f.notifications.deliveryStatus('daily:2026-12-31')).toMatchObject({
      email: { delivered: false },
    });
    expect(f.send).not.toHaveBeenCalled();
  });
});
