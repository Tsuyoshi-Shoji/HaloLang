import { afterEach, describe, expect, it, vi } from 'vitest';
import { CostGuardMonitor, type GuardMonitorSample } from '../src/integrations/cost-guard-monitor.js';
import {
  LocalCostGuardMonitorWatchdog, localMonitorHeartbeatKey,
} from '../src/integrations/cost-guard-monitor-watchdog-local.js';
import { CostGuardNotifications } from '../src/integrations/cost-guard-notifications.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { salesActivityKey } from '../src/integrations/cost-guard-admin-activity.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

const features = ['chatFree', 'chatPaid', 'occupation', 'call'] as const;
afterEach(() => vi.restoreAllMocks());

async function fixture() {
  let now = Date.UTC(2026, 11, 15, 12);
  const store = new MemoryCostGuardStore();
  const switches = new CostGuardSwitches(store, () => now);
  for (const feature of features) {
    await switches.changeManual(feature, 'on', 'off', null, 'admin', 'release');
  }
  await store.transact(async (tx) => {
    await tx.get(salesActivityKey);
    tx.put(salesActivityKey, { lastActivityAtMs: now });
  });
  const watchdog = new LocalCostGuardMonitorWatchdog(store, () => now);
  const notifications = new CostGuardNotifications(store, { send: async () => {} }, () => now);
  const monitor = new CostGuardMonitor(switches, notifications, () => now);
  const sample = (): GuardMonitorSample => ({
    sampleId: 'local', measuredAtMs: now, lastEvaluationAtMs: now,
    monthlyBudgetMicroyen: 60_000_000_000, dayCostMicroyen: 0, monthCostMicroyen: 0,
    freeDayCostMicroyen: 0, previousDayCallMicroyen: 0, previousDayCallMs: 0,
    runDailyChecks: false, safetyFiveMinutes: { failures: 0, total: 0 }, aiTenMinutes: [],
    tokenIssuesOneHour: 0, purchaseFailuresOneHour: 0, lastAdminOrMonitoringAtMs: now,
  });
  const seed = async (value: object) => store.transact(async (tx) => {
    await tx.get(localMonitorHeartbeatKey);
    tx.put(localMonitorHeartbeatKey, value);
  });
  return {
    store, switches, watchdog, monitor, sample, seed,
    get now() { return now; },
    set now(value: number) { now = value; },
  };
}

describe('原価評価器のローカル独立監視部品', () => {
  it('評価器を呼べないまま5分経過すると停止し、復旧操作を拒否する', async () => {
    const f = await fixture();
    await f.seed({ lastSuccessfulAtMs: f.now });
    f.now += 299_999;
    expect(await f.watchdog.check()).toBe('healthy');
    f.now++;
    expect(await f.watchdog.check()).toBe('stopped');
    const restarted = new CostGuardSwitches(f.store, () => f.now);
    for (const feature of features) {
      const state = await restarted.read(feature);
      expect(state).toMatchObject({ state: 'off', causes: [expect.objectContaining({ code: 'monitorLost' })] });
      await expect(restarted.changeManual(feature, 'on', 'off', state.revision, 'admin', 'recovery'))
        .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    }
    await expect(f.watchdog.evaluateAndRecord(f.monitor, f.sample()))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
  });

  it('正常評価の完了後だけハートビートを更新し、失敗時は更新しない', async () => {
    const f = await fixture();
    await f.seed({ lastSuccessfulAtMs: f.now });
    f.now += 60_000;
    await f.watchdog.evaluateAndRecord(f.monitor, f.sample());
    expect(await f.store.read(localMonitorHeartbeatKey)).toMatchObject({ lastSuccessfulAtMs: f.now });
    f.now += 60_000;
    await expect(f.watchdog.evaluateAndRecord(f.monitor, { ...f.sample(), monthlyBudgetMicroyen: 0 }))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.store.read(localMonitorHeartbeatKey)).toMatchObject({ lastSuccessfulAtMs: f.now - 60_000 });
  });

  it('評価途中の停止を別のcheckで検出し、遅延完了で欠落を上書きしない', async () => {
    const f = await fixture();
    await f.seed({ lastSuccessfulAtMs: f.now });
    let finish!: () => void;
    const pending = f.watchdog.evaluateAndRecord({
      evaluate: () => new Promise((resolve) => { finish = () => resolve([]); }),
    }, f.sample());
    f.now += 300_000;
    expect(await f.watchdog.check()).toBe('stopped');
    finish();
    await expect(pending).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.store.read(localMonitorHeartbeatKey)).toMatchObject({ lastSuccessfulAtMs: f.now - 300_000 });
    expect((await f.switches.read('call')).state).toBe('off');
  });

  it('欠測・不正・未来のハートビートを健全と見なさず停止する', async () => {
    for (const kind of ['missing', 'invalid', 'future'] as const) {
      const f = await fixture();
      if (kind === 'invalid') await f.seed({ lastSuccessfulAtMs: 'invalid' });
      if (kind === 'future') await f.seed({ lastSuccessfulAtMs: f.now + 1 });
      await expect(f.watchdog.evaluateAndRecord(f.monitor, f.sample()))
        .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      expect(await f.watchdog.check()).toBe('stopped');
      expect((await f.switches.read('call')).state).toBe('off');
    }
  });

  it('読取失敗でも各停止を試み、失敗を呼出し側に返す', async () => {
    const f = await fixture();
    vi.spyOn(f.store, 'read').mockRejectedValueOnce(new Error('secret'));
    await expect(f.watchdog.check()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    for (const feature of features) expect((await f.switches.read(feature)).state).toBe('off');
  });

  it('停止の一部失敗時も他を止め、再試行で不足分を補う', async () => {
    const f = await fixture();
    vi.spyOn(CostGuardSwitches.prototype, 'stop').mockRejectedValueOnce(new Error('secret'));
    await expect(f.watchdog.check()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect((await f.switches.read('chatFree')).state).toBe('on');
    expect((await f.switches.read('call')).state).toBe('off');
    expect(await f.watchdog.check()).toBe('stopped');
    expect((await f.switches.read('chatFree')).state).toBe('off');
  });
});
