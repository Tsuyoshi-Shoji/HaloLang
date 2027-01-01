import { classifyOperatorActivityTime } from '../domain/operator-activity-time.js';
import { createHash } from 'node:crypto';
import {
  CostGuardError, type GuardFeature, guardConflict, guardInteger, guardUnavailable, jstPeriod,
} from '../domain/cost-guard.js';
import type { GuardKey, GuardStore, GuardTransaction } from '../repositories/cost-guard-store.js';
import { salesActivityKey } from './cost-guard-admin-activity.js';
import { enqueueGuardNotice, type GuardNotice } from './cost-guard-notifications.js';

export type GuardSwitchState = 'on' | 'off' | 'newDevicesOnly';
export type GuardStopCode =
  | 'manual' | 'freeDailyCost' | 'monthlyCost' | 'dailyCost'
  | 'aiFailure' | 'safetyFailure' | 'callUnitCost' | 'tokenIssuance'
  | 'purchaseFailure' | 'adminAbsence' | 'securityIncident' | 'monitorLost';
export type GuardStopCause = {
  readonly id: string;
  readonly code: GuardStopCode;
  readonly scope: 'all' | 'newDevicesOnly';
  readonly resumeAtMs: number | null;
};
export interface GuardSwitchSnapshot {
  readonly switch: GuardFeature;
  readonly state: GuardSwitchState;
  readonly revision: string | null;
  readonly causes: readonly GuardStopCause[];
}
type SwitchItem = {
  switch: GuardFeature;
  state: GuardSwitchState;
  revision?: string;
  causes?: GuardStopCause[];
};
type SalesActivity = { lastActivityAtMs: number; revision?: string };
const key = (feature: GuardFeature): GuardKey => ({ pk: 'FEATURE_SWITCH', sk: feature });
const eventKey = (feature: GuardFeature, id: string): GuardKey => ({
  pk: `GUARD_DETECTION#${feature}`,
  sk: createHash('sha256').update(id).digest('hex'),
});
const codes = new Set<GuardStopCode>([
  'manual', 'freeDailyCost', 'monthlyCost', 'dailyCost', 'aiFailure', 'safetyFailure',
  'callUnitCost', 'tokenIssuance', 'purchaseFailure', 'adminAbsence', 'securityIncident', 'monitorLost',
]);

function validSalesActivity(activity: SalesActivity | undefined, now: number): number {
  if (!activity || typeof activity.revision !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(activity.revision)) {
    throw guardUnavailable();
  }
  guardInteger(activity.lastActivityAtMs);
  if (activity.lastActivityAtMs > now) throw guardUnavailable();
  return activity.lastActivityAtMs;
}

function decode(feature: GuardFeature, item?: SwitchItem): GuardSwitchSnapshot {
  if (!item) return { switch: feature, state: 'off', revision: null, causes: [] };
  if (item.switch !== feature ||
      !['on', 'off', ...(feature === 'chatFree' ? ['newDevicesOnly'] : [])].includes(item.state) ||
      (item.revision !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.revision))) {
    throw guardUnavailable();
  }
  const causes = item.causes ?? (item.state === 'on' ? [] : [{
    id: 'legacy', code: 'manual' as const,
    scope: item.state === 'newDevicesOnly' ? 'newDevicesOnly' as const : 'all' as const,
    resumeAtMs: null,
  }]);
  if (!Array.isArray(causes) || causes.some((cause) =>
    !cause || typeof cause.id !== 'string' || !cause.id || !codes.has(cause.code) ||
    !['all', 'newDevicesOnly'].includes(cause.scope) ||
    (feature !== 'chatFree' && cause.scope !== 'all') ||
    (cause.resumeAtMs !== null && (feature !== 'chatFree' || cause.code !== 'freeDailyCost' ||
      !Number.isSafeInteger(cause.resumeAtMs) || cause.resumeAtMs < 0)))) throw guardUnavailable();
  if (effective(causes) !== item.state) throw guardUnavailable();
  return { switch: feature, state: item.state, revision: item.revision ?? null, causes };
}

function effective(causes: readonly GuardStopCause[]): GuardSwitchState {
  return causes.some((cause) => cause.scope === 'all')
    ? 'off' : causes.length ? 'newDevicesOnly' : 'on';
}

export class CostGuardSwitches {
  constructor(private readonly store: GuardStore, private readonly clock: () => number = Date.now) {}

  async read(feature: GuardFeature): Promise<GuardSwitchSnapshot> {
    try { return decode(feature, await this.store.read<SwitchItem>(key(feature))); }
    catch { throw guardUnavailable(); }
  }

  async readSalesActivity(now: number): Promise<number> {
    try {
      guardInteger(now);
      return validSalesActivity(await this.store.read<SalesActivity>(salesActivityKey), now);
    } catch { throw guardUnavailable(); }
  }

  async assertAllowed(feature: GuardFeature, firstTokenAtMs?: number): Promise<void> {
    const snapshot = await this.read(feature);
    if (snapshot.state === 'on') {
      if (feature === 'sales') {
        // 信頼時刻・巻戻り不能な活動基準・販売受付との原子性が未実装のため販売を解放しない。
        throw guardUnavailable();
      }
      return;
    }
    if (snapshot.state === 'newDevicesOnly') {
      if (firstTokenAtMs === undefined) throw guardUnavailable();
      guardInteger(firstTokenAtMs);
      if (firstTokenAtMs > this.clock()) throw guardUnavailable();
      if (jstPeriod(firstTokenAtMs).day !== jstPeriod(this.clock()).day) return;
    }
    throw new CostGuardError('FEATURE_PAUSED', 503, undefined, feature);
  }

  async stop(
    feature: GuardFeature,
    detectionId: string,
    code: Exclude<GuardStopCode, 'manual'>,
    scope: 'all' | 'newDevicesOnly' = 'all',
    notification?: Pick<GuardNotice, 'severity' | 'values'>,
  ): Promise<GuardSwitchSnapshot> {
    if (!detectionId || detectionId.length > 200 || !codes.has(code) ||
        (scope !== 'all' && (scope !== 'newDevicesOnly' || feature !== 'chatFree')) ||
        (code === 'freeDailyCost' && feature !== 'chatFree')) throw guardUnavailable();
    const now = guardInteger(this.clock());
    const cause: GuardStopCause = {
      id: createHash('sha256').update(detectionId).digest('hex'), code, scope,
      resumeAtMs: code === 'freeDailyCost' ? jstPeriod(now).dayEndMs : null,
    };
    return this.store.transact(async (tx) => {
      if (feature === 'sales' && code === 'adminAbsence') {
        const evaluatedAtMs = guardInteger(this.clock());
        const activityAtMs = validSalesActivity(await tx.get<SalesActivity>(salesActivityKey), evaluatedAtMs);
        if (classifyOperatorActivityTime(evaluatedAtMs, activityAtMs) === 'withinPeriod') {
          const current = decode(feature, await tx.get<SwitchItem>(key(feature)));
          tx.validateReadSet();
          return current;
        }
      }
      const event = eventKey(feature, detectionId);
      const previous = await tx.get<{ result: GuardSwitchSnapshot }>(event);
      if (previous) {
        if (feature !== 'sales') return previous.result;
        const current = decode(feature, await tx.get<SwitchItem>(key(feature)));
        tx.validateReadSet();
        return current.revision === previous.result.revision && current.state === previous.result.state
          ? previous.result : current;
      }
      const current = decode(feature, await tx.get<SwitchItem>(key(feature)));
      // sales は既存形式を維持する。停止済みでも検知イベントは必ず永続化する。
      const noop = (feature === 'sales' && current.state === 'off' && current.revision !== null) || current.causes.some((existing) =>
        existing.code === cause.code && existing.scope === cause.scope && existing.resumeAtMs === cause.resumeAtMs);
      const result = noop ? current : await this.write(
        tx, feature, [...current.causes, cause], 'incident', 'auto', now,
      );
      tx.put(event, { result, code, feature, detectedAtMs: now });
      await enqueueGuardNotice(tx, `stop:${feature}:${detectionId}`, {
        code, feature, occurredAtMs: now,
        severity: notification?.severity ?? (
          code === 'freeDailyCost' || code === 'tokenIssuance' ||
          (code === 'monthlyCost' && feature === 'chatFree') ? 'warning' : 'critical'
        ),
        values: notification?.values ?? {},
      });
      return result;
    });
  }

  async changeManual(
    feature: GuardFeature, state: GuardSwitchState,
    expectedState: GuardSwitchState, expectedRevision: string | null,
    actor: string, reason: 'incident' | 'maintenance' | 'recovery' | 'release',
  ): Promise<GuardSwitchSnapshot> {
    if (!actor || actor === 'auto' ||
        !['incident', 'maintenance', 'recovery', 'release'].includes(reason) ||
        !['on', 'off', ...(feature === 'chatFree' ? ['newDevicesOnly'] : [])].includes(state)) {
      throw guardUnavailable();
    }
    const now = guardInteger(this.clock());
    return this.store.transact(async (tx) => {
      const current = decode(feature, await tx.get<SwitchItem>(key(feature)));
      if (current.state !== expectedState || current.revision !== expectedRevision) throw guardConflict();
      // 根拠と監視復旧の確認を伴う解除手順が未実装のため停止原因を消せない。
      if (current.causes.some((cause) => cause.code === 'monitorLost')) throw guardUnavailable();
      if (current.revision !== null && ((state === 'on' && current.state !== 'on') ||
          (state === 'newDevicesOnly' && current.state === 'off')) && reason !== 'recovery') {
        throw guardUnavailable();
      }
      const causes: GuardStopCause[] = state === 'on' ? [] : [{
        id: `manual:${now}`, code: 'manual',
        scope: state === 'off' ? 'all' : 'newDevicesOnly', resumeAtMs: null,
      }];
      return this.write(tx, feature, causes, reason, actor, now);
    });
  }

  async resumeExpiredFreeDaily(): Promise<GuardSwitchSnapshot> {
    // 日付変更だけでは復旧せず、責任者の手動承認まで停止を維持する。
    return this.read('chatFree');
  }

  private async write(
    tx: GuardTransaction, feature: GuardFeature, causes: readonly GuardStopCause[],
    reason: string, changedBy: string, now: number,
  ): Promise<GuardSwitchSnapshot> {
    const state = effective(causes);
    const changedAt = new Date(now).toISOString();
    const revision = tx.put(key(feature), {
      switch: feature, state, reason, changedAt, changedBy,
      ...(feature === 'sales' ? {} : { causes }),
    });
    const auditKey = { pk: `AUDIT#${feature}`, sk: `${changedAt}#${revision}` };
    await tx.get(auditKey);
    tx.put(auditKey, {
      switch: feature, state, reason, changedAt, changedBy,
      ...(feature === 'sales' ? {} : { causes }),
    }, revision);
    return { switch: feature, state, revision, causes: feature === 'sales' ? [] : causes };
  }
}
