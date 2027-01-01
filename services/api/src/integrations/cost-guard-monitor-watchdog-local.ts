import { guardInteger, guardUnavailable } from '../domain/cost-guard.js';
import { MemoryCostGuardStore, type GuardKey } from '../repositories/cost-guard-store.js';
import type { CostGuardMonitor, GuardMonitorSample } from './cost-guard-monitor.js';
import { CostGuardSwitches } from './cost-guard-switches.js';

export const localMonitorHeartbeatKey: GuardKey = { pk: 'LOCAL_MONITOR_WATCHDOG', sk: 'heartbeat' };
const maxHeartbeatAgeMs = 300_000;
const features = ['chatFree', 'chatPaid', 'occupation', 'call'] as const;
type Heartbeat = { lastSuccessfulAtMs: number; revision?: string };

function isFresh(heartbeat: Heartbeat | undefined, now: number): boolean {
  return !!heartbeat && typeof heartbeat.revision === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(heartbeat.revision) &&
    Number.isSafeInteger(heartbeat.lastSuccessfulAtMs) &&
    heartbeat.lastSuccessfulAtMs >= 0 && heartbeat.lastSuccessfulAtMs <= now &&
    now - heartbeat.lastSuccessfulAtMs < maxHeartbeatAgeMs;
}

// スケジューラーや実ストアに接続しないローカル模擬専用。
export class LocalCostGuardMonitorWatchdog {
  private readonly switches: CostGuardSwitches;

  constructor(
    private readonly store: MemoryCostGuardStore,
    private readonly clock: () => number = Date.now,
  ) {
    this.switches = new CostGuardSwitches(store, clock);
  }

  async evaluateAndRecord(
    monitor: Pick<CostGuardMonitor, 'evaluate'>,
    sample: GuardMonitorSample,
  ): Promise<void> {
    await monitor.evaluate(sample);
    const now = guardInteger(this.clock());
    await this.store.transact(async (tx) => {
      const current = await tx.get<Heartbeat>(localMonitorHeartbeatKey);
      if (!isFresh(current, now)) throw guardUnavailable();
      tx.put(localMonitorHeartbeatKey, { lastSuccessfulAtMs: now });
    });
  }

  async check(): Promise<'healthy' | 'stopped'> {
    let failed = false;
    let now: number | undefined;
    let heartbeat: Heartbeat | undefined;
    try {
      now = guardInteger(this.clock());
      heartbeat = await this.store.read<Heartbeat>(localMonitorHeartbeatKey);
    } catch {
      failed = true;
    }
    if (now !== undefined && !failed && isFresh(heartbeat, now)) return 'healthy';

    for (const feature of features) {
      try {
        await this.switches.stop(feature, `local-watchdog:${now ?? 'invalid'}`, 'monitorLost');
      } catch {
        failed = true;
      }
    }
    if (failed) throw guardUnavailable();
    return 'stopped';
  }
}
