import { GUARD_RETENTION_MS, guardInteger, guardUnavailable, jstPeriod } from '../domain/cost-guard.js';
import type { GuardStore } from '../repositories/cost-guard-store.js';
import {
  adjustGuardCost, costGuardKey, type GuardCostLedger, guardCounter,
} from './cost-guard-ledger.js';
import { CostGuardNotifications } from './cost-guard-notifications.js';
import { CostGuardSwitches } from './cost-guard-switches.js';

function baseDayAmount(timestamp: number): number {
  const date = new Date(timestamp + 9 * 3_600_000);
  const days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  return Math.floor(10_000_000_000 / days) +
    (date.getUTCDate() === days ? 10_000_000_000 % days : 0);
}

function hasRecordedBase(ledger: GuardCostLedger | undefined, amount: number): boolean {
  if (!ledger?.pools?.base) return false;
  const base = guardCounter(ledger.pools.base);
  return base.used === amount && base.held === 0;
}

export class CostGuardAccounting {
  constructor(
    private readonly store: GuardStore,
    private readonly switches: CostGuardSwitches,
    private readonly notifications: CostGuardNotifications,
    private readonly monthlyLimit: () => Promise<number>,
    private readonly clock: () => number = Date.now,
  ) {}

  async recordBaseDay(day: string): Promise<number> {
    const now = guardInteger(this.clock());
    const timestamp = Date.parse(`${day}T00:00:00+09:00`);
    if (!Number.isSafeInteger(timestamp) || jstPeriod(timestamp).day !== day ||
        day > jstPeriod(now).day || now - timestamp >= GUARD_RETENTION_MS) throw guardUnavailable();
    const month = day.slice(0, 7);
    // 月10,000円を日割りし、除算の端数は月末にまとめる。
    const amount = baseDayAmount(timestamp);
    return this.store.transact(async (tx) => {
      const key = costGuardKey(`BASE_DAY#${day}`);
      const previous = await tx.get<{ amount: number }>(key);
      if (previous) {
        if (previous.amount !== amount) throw guardUnavailable();
        tx.validateReadSet();
        return previous.amount;
      }
      const dailyLedger = await tx.get<GuardCostLedger>(costGuardKey(`COST#DAY#${day}`));
      if (dailyLedger?.pools?.base) {
        const base = guardCounter(dailyLedger.pools.base);
        if (base.used !== 0 || base.held !== 0) throw guardUnavailable();
      }
      await adjustGuardCost(tx, { day, month }, 'base', 0, amount, now);
      tx.put(key, { amount, ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) });
      return amount;
    });
  }

  async dailyReport(day: string): Promise<void> {
    const now = guardInteger(this.clock());
    const timestamp = Date.parse(`${day}T00:00:00+09:00`);
    if (!Number.isSafeInteger(timestamp) || jstPeriod(timestamp).day !== day ||
        day >= jstPeriod(now).day || now - timestamp >= GUARD_RETENTION_MS) throw guardUnavailable();
    const expectedBase = baseDayAmount(timestamp);
    const currentMonth = jstPeriod(now).month;
    const features = ['sales', 'chatFree', 'chatPaid', 'occupation', 'call'] as const;
    const snapshots = await Promise.all(features.map((feature) => this.switches.read(feature)));
    const limitMicroyen = guardInteger(await this.monthlyLimit(), 1);
    await this.store.transact(async (tx) => {
      const base = await tx.get<{ amount: number }>(costGuardKey(`BASE_DAY#${day}`));
      const previous = await tx.get<GuardCostLedger>(costGuardKey(`COST#DAY#${day}`));
      if (!base || base.amount !== expectedBase || !hasRecordedBase(previous, expectedBase) ||
          !previous?.pools?.free || !previous.pools.paidChat ||
          !previous.pools.call || !previous.pools.base) {
        throw guardUnavailable();
      }
      const month = await tx.get<GuardCostLedger>(costGuardKey(`COST#MONTH#${currentMonth}`));
      if (!month?.pools?.base) throw guardUnavailable();
      const monthBase = guardCounter(month.pools.base);
      if (monthBase.held !== 0 || (day.slice(0, 7) === currentMonth && monthBase.used < expectedBase)) {
        throw guardUnavailable();
      }
      const currentDay = Number(jstPeriod(now).day.slice(8));
      let expectedMonthBase = 0;
      for (let date = 1; date < currentDay; date++) {
        const baseDay = `${currentMonth}-${String(date).padStart(2, '0')}`;
        const marker = baseDay === day ? base :
          await tx.get<{ amount: number }>(costGuardKey(`BASE_DAY#${baseDay}`));
        const dailyLedger = baseDay === day ? previous :
          await tx.get<GuardCostLedger>(costGuardKey(`COST#DAY#${baseDay}`));
        const amount = baseDayAmount(Date.parse(`${baseDay}T00:00:00+09:00`));
        if (!marker || marker.amount !== amount || !hasRecordedBase(dailyLedger, amount)) {
          throw guardUnavailable();
        }
        expectedMonthBase = guardInteger(expectedMonthBase + amount);
      }
      if (monthBase.used < expectedMonthBase) throw guardUnavailable();
      const sum = (ledger?: GuardCostLedger) => ['free', 'paidChat', 'call', 'base'].reduce(
        (total, pool) => {
          if (ledger && !ledger.pools?.[pool as keyof GuardCostLedger['pools']]) throw guardUnavailable();
          const counter = guardCounter(ledger?.pools?.[pool as keyof GuardCostLedger['pools']]);
          return guardInteger(total + counter.used + counter.held);
        }, 0,
      );
      sum(previous);
      const dailyPools = previous.pools;
      const monthly = sum(month);
      await this.notifications.enqueueInTransaction(tx, `daily:${day}`, {
        code: 'dailyReport', severity: 'daily', occurredAtMs: now, reportDay: day,
        features: snapshots.filter((snapshot) => snapshot.state !== 'on').map((snapshot) => snapshot.switch),
        values: {
          freeMicroyen: dailyPools.free.used,
          paidChatMicroyen: dailyPools.paidChat.used,
          callMicroyen: dailyPools.call.used,
          baseMicroyen: dailyPools.base.used,
          costMicroyen: monthly, limitMicroyen,
        },
      });
    });
  }
}
