import { classifyOperatorActivityTime } from '../domain/operator-activity-time.js';
import { guardInteger, guardUnavailable, type GuardFeature } from '../domain/cost-guard.js';
import { CostGuardNotifications } from './cost-guard-notifications.js';
import { CostGuardSwitches, type GuardStopCode } from './cost-guard-switches.js';

export interface GuardMonitorSample {
  readonly sampleId: string;
  readonly measuredAtMs: number;
  readonly lastEvaluationAtMs: number;
  readonly monthlyBudgetMicroyen: number;
  readonly monthCostMicroyen: number;
  readonly dayCostMicroyen: number;
  readonly freeDayCostMicroyen: number;
  readonly previousDayCallMicroyen: number;
  readonly previousDayCallMs: number;
  readonly runDailyChecks: boolean;
  readonly safetyFiveMinutes: { readonly failures: number; readonly total: number };
  readonly aiTenMinutes: readonly {
    readonly feature: 'chatFree' | 'chatPaid' | 'occupation' | 'call';
    readonly failures: number;
    readonly total: number;
  }[];
  readonly tokenIssuesOneHour: number;
  readonly purchaseFailuresOneHour: number;
  readonly lastAdminOrMonitoringAtMs: number;
}
export type GuardStopDecision = {
  readonly feature: GuardFeature;
  readonly code: Exclude<GuardStopCode, 'manual'>;
  readonly scope: 'all' | 'newDevicesOnly';
  readonly severity: 'warning' | 'critical';
};
const allFeatures: readonly GuardFeature[] = ['chatFree', 'chatPaid', 'occupation', 'call', 'sales'];

export function guardStopDecisions(sample: GuardMonitorSample, now: number): readonly GuardStopDecision[] {
  for (const value of [
    now, sample.measuredAtMs, sample.lastEvaluationAtMs, sample.monthlyBudgetMicroyen,
    sample.monthCostMicroyen, sample.dayCostMicroyen, sample.freeDayCostMicroyen,
    sample.previousDayCallMicroyen, sample.previousDayCallMs, sample.tokenIssuesOneHour,
    sample.purchaseFailuresOneHour, sample.lastAdminOrMonitoringAtMs,
  ]) guardInteger(value);
  if (sample.monthlyBudgetMicroyen === 0 || sample.measuredAtMs > now ||
      now - sample.measuredAtMs > 30_000 || sample.lastEvaluationAtMs > now ||
      sample.lastAdminOrMonitoringAtMs > now || typeof sample.runDailyChecks !== 'boolean') throw guardUnavailable();
  const decisions: GuardStopDecision[] = [];
  const add = (
    feature: GuardFeature, code: GuardStopDecision['code'],
    severity: GuardStopDecision['severity'] = 'critical', scope: GuardStopDecision['scope'] = 'all',
  ) => decisions.push({ feature, code, severity, scope });
  const fraction = (failures: number, total: number, numerator: number) => {
    guardInteger(failures);
    guardInteger(total);
    if (failures > total) throw guardUnavailable();
    return total >= 20 && BigInt(failures) * 100n > BigInt(total) * BigInt(numerator);
  };
  if (fraction(sample.safetyFiveMinutes.failures, sample.safetyFiveMinutes.total, 20)) add('call', 'safetyFailure');
  for (const window of sample.aiTenMinutes) {
    if (!['chatFree', 'chatPaid', 'occupation', 'call'].includes(window.feature)) throw guardUnavailable();
    if (fraction(window.failures, window.total, 30)) add(window.feature, 'aiFailure');
  }
  if (sample.freeDayCostMicroyen > 1_000_000_000) add('chatFree', 'freeDailyCost', 'warning');
  if (sample.runDailyChecks && sample.previousDayCallMs > 0) {
    const weighted = BigInt(sample.previousDayCallMicroyen) * 60_000n;
    if (weighted > BigInt(sample.previousDayCallMs) * 1_600_000n) add('call', 'callUnitCost');
  }
  if (BigInt(sample.dayCostMicroyen) * 5n > BigInt(sample.monthlyBudgetMicroyen)) {
    for (const feature of allFeatures) add(feature, 'dailyCost');
  }
  if (sample.monthCostMicroyen >= sample.monthlyBudgetMicroyen) {
    for (const feature of allFeatures) add(feature, 'monthlyCost');
  } else if (BigInt(sample.monthCostMicroyen) * 5n >= BigInt(sample.monthlyBudgetMicroyen) * 4n) {
    add('chatFree', 'monthlyCost', 'warning');
  }
  if (sample.tokenIssuesOneHour > 500) add('chatFree', 'tokenIssuance', 'warning', 'newDevicesOnly');
  if (sample.purchaseFailuresOneHour > 5) add('sales', 'purchaseFailure');
  if (classifyOperatorActivityTime(now, sample.lastAdminOrMonitoringAtMs) === 'elapsed') add('sales', 'adminAbsence');
  return decisions;
}

export class CostGuardMonitor {
  constructor(
    private readonly switches: CostGuardSwitches,
    private readonly notifications: CostGuardNotifications,
    private readonly clock: () => number = Date.now,
  ) {}

  async evaluate(sample: GuardMonitorSample): Promise<readonly GuardStopDecision[]> {
    if (!sample.sampleId || sample.sampleId.length > 100) throw guardUnavailable();
    const now = guardInteger(this.clock());
    let failed = false;
    const activity = classifyOperatorActivityTime(now, sample.lastAdminOrMonitoringAtMs);
    const activityInvalid = activity === 'invalid' || activity === 'missing';
    const attempt = async (action: () => Promise<unknown>) => {
      try { await action(); } catch { failed = true; }
    };
    const reportActivityFailure = async () => {
      failed = true;
      await attempt(() => this.notifications.enqueue(`admin-activity:${sample.sampleId}`, {
        code: 'adminActivityUnavailable', severity: 'critical', feature: 'sales', occurredAtMs: now, values: {},
      }));
    };
    if (activityInvalid) await reportActivityFailure();
    let recordedActivity = now;
    try { recordedActivity = await this.switches.readSalesActivity(now); }
    catch { await reportActivityFailure(); }
    const decisions = [...guardStopDecisions({ ...sample, lastAdminOrMonitoringAtMs: recordedActivity }, now)];
    if (now - sample.lastEvaluationAtMs >= 300_000) {
      await attempt(() => this.notifications.enqueue(`monitor:${sample.sampleId}`, {
        code: 'monitorLost', severity: 'critical', occurredAtMs: now, values: {},
      }));
      for (const feature of ['chatFree', 'chatPaid', 'occupation', 'call'] as const) {
        decisions.push({ feature, code: 'monitorLost', scope: 'all', severity: 'critical' });
      }
    }
    if (sample.runDailyChecks && sample.previousDayCallMs > 0 &&
        BigInt(sample.previousDayCallMicroyen) * 60_000n > BigInt(sample.previousDayCallMs) * 1_200_000n) {
      await attempt(() => this.notifications.enqueue(`call-cost:${sample.sampleId}`, {
        code: 'callUnitCost', severity: 'warning', occurredAtMs: now,
        values: { costMicroyen: sample.previousDayCallMicroyen, callMs: sample.previousDayCallMs },
      }));
    }
    const applied: GuardStopDecision[] = [];
    for (const decision of decisions) {
      try {
        const result = await this.switches.stop(
          decision.feature, `${sample.sampleId}:${decision.code}:${decision.scope}`,
          decision.code, decision.scope, { severity: decision.severity, values: {} },
        );
        if (decision.feature !== 'sales' || result.state === 'off') applied.push(decision);
      } catch {
        if (decision.code === 'adminAbsence') await reportActivityFailure();
        else failed = true;
      }
    }
    if (failed) throw guardUnavailable();
    return applied;
  }
}
