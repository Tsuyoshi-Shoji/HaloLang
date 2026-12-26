import { describe, expect, it, vi } from 'vitest';
import { guardConflict, guardUnavailable } from '../src/domain/cost-guard.js';
import { CostGuardAccounting } from '../src/integrations/cost-guard-accounting.js';
import { costGuardKey, type GuardCostLedger } from '../src/integrations/cost-guard-ledger.js';
import { CostGuardNotifications, type GuardNoticeSender } from '../src/integrations/cost-guard-notifications.js';
import { CostGuardReportRetryLocal } from '../src/integrations/cost-guard-report-retry-local.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { MemoryCostGuardStore, type GuardKey, type GuardStore } from '../src/repositories/cost-guard-store.js';

const day = '2026-12-01';
const id = `daily:${day}`;
const failure = (stage: 'evidence' | 'report' | 'delivery') =>
  ({ state: 'failed', stage, code: 'TEMPORARILY_UNAVAILABLE' });

function fixture() {
  let now = Date.parse('2026-12-02T12:00:00+09:00');
  const store = new MemoryCostGuardStore();
  const send = vi.fn<GuardNoticeSender['send']>(async () => {});
  const limit = vi.fn(async () => 60_000_000_000);
  const clock = () => now;
  const notifications = new CostGuardNotifications(store, { send }, clock);
  const accounting = (readStore: GuardStore = store) =>
    new CostGuardAccounting(
      readStore, new CostGuardSwitches(readStore, clock),
      new CostGuardNotifications(readStore, { send }, clock), limit, clock,
    );
  const runner = (readStore: GuardStore = store) =>
    new CostGuardReportRetryLocal(readStore, accounting(readStore), notifications, clock);
  return {
    store, send, limit, notifications, accounting, runner,
    get now() { return now; },
    setNow: (value: number) => { now = value; },
  };
}

describe('日次原価報告のローカル再試行', () => {
  it('証拠が欠落すると計上も報告も配送もせず、復旧後に同じIDで処理する', async () => {
    const f = fixture();
    expect(await f.runner().run(day)).toEqual(failure('evidence'));
    expect(await f.store.read(costGuardKey(`BASE_DAY#${day}`))).toBeUndefined();
    expect(await f.notifications.deliveryStatus(id)).toBeUndefined();
    expect(f.send).not.toHaveBeenCalled();
    await f.accounting().recordBaseDay(day);
    expect(await f.runner().run(day)).toEqual({ state: 'complete' });
    expect(await f.runner().run(day)).toEqual({ state: 'complete' });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0][2]).toBe(`${id}:email`);
  });

  it('報告登録失敗と配送失敗を区別して再試行し、基盤費を重複計上しない', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    const before = await f.store.read(costGuardKey(`COST#DAY#${day}`));
    f.limit.mockRejectedValueOnce(guardUnavailable());
    expect(await f.runner().run(day)).toEqual(failure('report'));
    expect(f.send).not.toHaveBeenCalled();
    f.send.mockRejectedValueOnce(new Error('secret'));
    expect(await f.runner().run(day)).toEqual(failure('delivery'));
    f.setNow(Date.parse('2026-12-02T12:01:00+09:00'));
    expect(await f.runner().run(day)).toEqual({ state: 'complete' });
    expect(f.send.mock.calls.map((call) => call[2])).toEqual([`${id}:email`, `${id}:email`]);
    expect(await f.store.read(costGuardKey(`COST#DAY#${day}`))).toEqual(before);
  });

  it('報告登録または配送の確定応答喪失後も同じIDで再試行する', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    const reportLost = new Error('report response lost');
    const accounting = f.accounting();
    const originalReport = accounting.dailyReport.bind(accounting);
    vi.spyOn(accounting, 'dailyReport').mockImplementationOnce(async (value) => {
      await originalReport(value);
      throw reportLost;
    });
    const runner = new CostGuardReportRetryLocal(f.store, accounting, f.notifications, () => Date.parse('2026-12-02T12:00:00+09:00'));
    await expect(runner.run(day)).rejects.toBe(reportLost);
    expect(f.send).not.toHaveBeenCalled();
    const deliver = f.notifications.deliver.bind(f.notifications);
    const deliveryLost = new Error('delivery response lost');
    vi.spyOn(f.notifications, 'deliver').mockImplementationOnce(async (value) => {
      await deliver(value);
      throw deliveryLost;
    });
    await expect(runner.run(day)).rejects.toBe(deliveryLost);
    expect(await runner.run(day)).toEqual({ state: 'complete' });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0][2]).toBe(`${id}:email`);
  });

  it('既存の競合エラーを一時障害と混同せず返す', async () => {
    const f = fixture();
    const conflict: GuardStore = {
      read: <T extends object>(key: GuardKey) => f.store.read<T>(key),
      transact: async () => { throw guardConflict(); },
    };
    expect(await f.runner(conflict).run(day)).toEqual({
      state: 'failed', stage: 'evidence', code: 'STATE_CHANGED',
    });
    expect(f.send).not.toHaveBeenCalled();
  });

  it.each(['evidence', 'report', 'delivery', 'status'] as const)(
    '%s の想定外例外を再試行可能な失敗に偽装せず伝播する', async (stage) => {
      const f = fixture();
      await f.accounting().recordBaseDay(day);
      const error = new Error('unexpected');
      const store: GuardStore = {
        read: <T extends object>(key: GuardKey) => f.store.read<T>(key),
        transact: stage === 'evidence' ? async () => { throw error; } : (action) => f.store.transact(action),
      };
      const accounting = f.accounting();
      if (stage === 'report') vi.spyOn(accounting, 'dailyReport').mockRejectedValueOnce(error);
      if (stage === 'delivery') vi.spyOn(f.notifications, 'deliver').mockRejectedValueOnce(error);
      if (stage === 'status') vi.spyOn(f.notifications, 'deliveryStatus').mockRejectedValueOnce(error);
      const runner = new CostGuardReportRetryLocal(store, accounting, f.notifications, () => f.now);
      await expect(runner.run(day)).rejects.toBe(error);
      if (stage !== 'status') expect(f.send).not.toHaveBeenCalled();
    },
  );

  it('配送APIが例外なしで戻っても配送記録が未完なら完了としない', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    vi.spyOn(f.notifications, 'deliver').mockResolvedValueOnce();
    expect(await f.runner().run(day)).toEqual(failure('delivery'));
    expect(await f.notifications.deliveryStatus(id)).toMatchObject({ email: { delivered: false } });
    expect(f.send).not.toHaveBeenCalled();
  });

  it.each([{ used: 322_580_646, held: 0 }, { used: 322_580_645, held: 1 }])(
    '日別基盤費の不整合を報告前に拒否する: %o', async (base) => {
      const f = fixture();
      await f.accounting().recordBaseDay(day);
      const key = costGuardKey(`COST#DAY#${day}`);
      await f.store.transact(async (tx) => {
        const ledger = await tx.get<GuardCostLedger>(key);
        if (!ledger) throw new Error('missing');
        tx.put(key, { ...ledger, pools: { ...ledger.pools, base } });
      });
      expect(await f.runner().run(day)).toEqual(failure('evidence'));
      expect(await f.notifications.deliveryStatus(id)).toBeUndefined();
    },
  );

  it('読取直後の競合を再検証して不整合を拒否する', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    const key = costGuardKey(`BASE_DAY#${day}`);
    let injected = false;
    const racing: GuardStore = {
      read: <T extends object>(k: GuardKey) => f.store.read<T>(k),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(k: GuardKey) => {
          const value = await tx.get<T>(k);
          if (k.pk === key.pk && !injected) {
            injected = true;
            await f.store.transact(async (other) => {
              await other.get(key);
              other.put(key, { amount: 0 });
            });
          }
          return value;
        },
      })),
    };
    expect(await f.runner(racing).run(day)).toEqual(failure('evidence'));
    expect(await f.notifications.deliveryStatus(id)).toBeUndefined();
  });

  it('revisionのない記録は競合確認できないため拒否する', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    const old: GuardStore = {
      read: <T extends object>(key: GuardKey) => f.store.read<T>(key),
      transact: (action) => f.store.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const value = await tx.get<T>(key);
          if (key.pk !== costGuardKey(`BASE_DAY#${day}`).pk || !value) return value;
          const result = { ...value };
          delete result.revision;
          return result;
        },
      })),
    };
    expect(await f.runner(old).run(day)).toEqual(failure('evidence'));
    expect(f.send).not.toHaveBeenCalled();
  });

  it('報告中の日付変更は配送を保留し、翌日に証拠を再確認する', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    f.limit.mockImplementationOnce(async () => {
      f.setNow(Date.parse('2026-12-03T00:00:00+09:00'));
      return 60_000_000_000;
    });
    expect(await f.runner().run(day)).toEqual(failure('report'));
    expect(f.send).not.toHaveBeenCalled();
    expect(await f.runner().run(day)).toEqual(failure('evidence'));
    await f.accounting().recordBaseDay('2026-12-02');
    expect(await f.runner().run(day)).toEqual({ state: 'complete' });
  });

  it('報告中の時計巻戻りは配送を保留する', async () => {
    const f = fixture();
    await f.accounting().recordBaseDay(day);
    f.limit.mockImplementationOnce(async () => {
      f.setNow(Date.parse('2026-12-02T11:59:59+09:00'));
      return 60_000_000_000;
    });
    expect(await f.runner().run(day)).toEqual(failure('report'));
    expect(f.send).not.toHaveBeenCalled();
  });

  it('月初は当月台帳がなければ報告を保留する', async () => {
    const f = fixture();
    f.setNow(Date.parse('2027-01-01T12:00:00+09:00'));
    await f.accounting().recordBaseDay('2026-12-31');
    expect(await f.runner().run('2026-12-31')).toEqual(failure('evidence'));
    expect(f.send).not.toHaveBeenCalled();
    await f.accounting().recordBaseDay('2027-01-01');
    expect(await f.runner().run('2026-12-31')).toEqual({ state: 'complete' });
  });

  it('閏月の各日の計上証拠を確認して報告する', async () => {
    const f = fixture();
    f.setNow(Date.parse('2028-02-29T12:00:00+09:00'));
    for (let date = 1; date <= 28; date++) {
      await f.accounting().recordBaseDay(`2028-02-${String(date).padStart(2, '0')}`);
    }
    expect(await f.runner().run('2028-02-28')).toEqual({ state: 'complete' });
    expect(f.send.mock.calls[0][2]).toBe('daily:2028-02-28:email');
  });
});
