import {
  CostGuardError, GUARD_RETENTION_MS, guardInteger, guardUnavailable, jstPeriod, type GuardFailure,
} from '../domain/cost-guard.js';
import type { GuardStore } from '../repositories/cost-guard-store.js';
import type { CostGuardAccounting } from './cost-guard-accounting.js';
import { costGuardKey, guardCounter, type GuardCostLedger } from './cost-guard-ledger.js';
import type { CostGuardNotifications } from './cost-guard-notifications.js';

type ReportStage = 'evidence' | 'report' | 'delivery';
export type LocalReportResult =
  | { readonly state: 'complete' }
  | { readonly state: 'failed'; readonly stage: ReportStage; readonly code: GuardFailure };

function dayAmount(timestamp: number): number {
  const date = new Date(timestamp + 9 * 3_600_000);
  const days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  return Math.floor(10_000_000_000 / days) +
    (date.getUTCDate() === days ? 10_000_000_000 % days : 0);
}

// 既存の計上・通知を利用するローカル再試行。スケジューラーや耐久監視ではない。
export class CostGuardReportRetryLocal {
  constructor(
    private readonly store: GuardStore,
    private readonly accounting: CostGuardAccounting,
    private readonly notifications: CostGuardNotifications,
    private readonly clock: () => number = Date.now,
  ) {}

  async run(day: string): Promise<LocalReportResult> {
    let stage: ReportStage = 'evidence';
    try {
      const now = guardInteger(this.clock());
      const period = jstPeriod(now);
      const checkClock = () => {
        const current = guardInteger(this.clock());
        if (current < now || jstPeriod(current).day !== period.day) throw guardUnavailable();
      };
      const timestamp = Date.parse(`${day}T00:00:00+09:00`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isSafeInteger(timestamp) ||
          jstPeriod(timestamp).day !== day || day >= period.day || now - timestamp >= GUARD_RETENTION_MS) {
        throw guardUnavailable();
      }

      await this.store.transact(async (tx) => {
        const readDay = async (target: string) => {
          const marker = await tx.get<{ amount: number }>(costGuardKey(`BASE_DAY#${target}`));
          const ledger = await tx.get<GuardCostLedger>(costGuardKey(`COST#DAY#${target}`));
          const amount = dayAmount(Date.parse(`${target}T00:00:00+09:00`));
          if (!marker?.revision || marker.amount !== amount || !ledger?.revision || !ledger.pools?.base) {
            throw guardUnavailable();
          }
          const base = guardCounter(ledger.pools.base);
          if (base.used !== amount || base.held !== 0) throw guardUnavailable();
          return amount;
        };
        await readDay(day);
        let expected = 0;
        const currentDay = Number(period.day.slice(8));
        for (let date = 1; date < currentDay; date++) {
          const target = `${period.month}-${String(date).padStart(2, '0')}`;
          expected = guardInteger(expected + (target === day ? dayAmount(timestamp) : await readDay(target)));
        }
        const month = await tx.get<GuardCostLedger>(costGuardKey(`COST#MONTH#${period.month}`));
        if (!month?.revision || !month.pools?.base) throw guardUnavailable();
        const base = guardCounter(month.pools.base);
        if (base.held !== 0 || base.used < expected) throw guardUnavailable();
        tx.validateReadSet();
      });
      checkClock();
      stage = 'report';
      await this.accounting.dailyReport(day);
      checkClock();
      stage = 'delivery';
      const id = `daily:${day}`;
      await this.notifications.deliver(id);
      const status = await this.notifications.deliveryStatus(id);
      if (status?.email?.delivered !== true || status.sms !== null) throw guardUnavailable();
      return { state: 'complete' };
    } catch (error) {
      if (!(error instanceof CostGuardError)) throw error;
      return { state: 'failed', stage, code: error.code };
    }
  }
}
