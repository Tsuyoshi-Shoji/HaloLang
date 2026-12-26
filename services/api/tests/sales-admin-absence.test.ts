import { salesActivityKey } from '../src/integrations/cost-guard-admin-activity.js';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { CostGuardMonitor, guardStopDecisions, type GuardMonitorSample } from '../src/integrations/cost-guard-monitor.js';
import { CostGuardNotifications } from '../src/integrations/cost-guard-notifications.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { DynamoCostGuardStore, MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

const day = 86_400_000;
const initialTime = Date.UTC(2026, 11, 15, 12);

async function recordActivity(store: MemoryCostGuardStore, lastActivityAtMs: number) {
  await store.transact(async (tx) => {
    await tx.get(salesActivityKey);
    tx.put(salesActivityKey, { lastActivityAtMs });
  });
}

function sample(now: number, lastActivity: number): GuardMonitorSample {
  return {
    sampleId: 'absence-sample', measuredAtMs: now, lastEvaluationAtMs: now,
    monthlyBudgetMicroyen: 60_000_000_000, monthCostMicroyen: 0, dayCostMicroyen: 0,
    freeDayCostMicroyen: 0, previousDayCallMicroyen: 0, previousDayCallMs: 0,
    runDailyChecks: false, safetyFiveMinutes: { failures: 0, total: 0 },
    aiTenMinutes: [], tokenIssuesOneHour: 0, purchaseFailuresOneHour: 0,
    lastAdminOrMonitoringAtMs: lastActivity,
  };
}

describe('販売停止の無応答判定', () => {
  it('14日直前は停止せず境界で停止し、未来・不正・古い観測は拒否する', () => {
    expect(guardStopDecisions(sample(initialTime, initialTime - 14 * day + 1), initialTime)).toEqual([]);
    expect(guardStopDecisions(sample(initialTime, initialTime - 14 * day), initialTime))
      .toMatchObject([{ feature: 'sales', code: 'adminAbsence' }]);
    for (const value of [initialTime + 1, -1, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => guardStopDecisions(sample(initialTime, value), initialTime))
        .toThrow(expect.objectContaining({ code: 'TEMPORARILY_UNAVAILABLE' }));
    }
    expect(() => guardStopDecisions({
      ...sample(initialTime, initialTime - 14 * day), measuredAtMs: initialTime - 30_001,
    }, initialTime)).toThrow(expect.objectContaining({ code: 'TEMPORARILY_UNAVAILABLE' }));
  });

  it('停止の再送は冪等で、活動時刻が更新されても自動復旧しない', async () => {
    let now = initialTime;
    const store = new MemoryCostGuardStore();
    await recordActivity(store, initialTime - 14 * day);
    const switches = new CostGuardSwitches(store, () => now);
    await switches.changeManual('sales', 'on', 'off', null, 'admin', 'release');
    const notifications = new CostGuardNotifications(store, { send: vi.fn(async () => {}) }, () => now);
    const monitor = new CostGuardMonitor(switches, notifications, () => now);
    const stale = sample(now, now - 14 * day);
    await monitor.evaluate(stale);
    const stopped = await switches.read('sales');
    expect(stopped.state).toBe('off');
    const noticeId = 'stop:sales:absence-sample:adminAbsence:all';
    const pending = await notifications.deliveryStatus(noticeId);
    expect(pending?.email).toMatchObject({ delivered: false, attempts: 0 });
    await monitor.evaluate(stale);
    expect(await switches.read('sales')).toEqual(stopped);
    expect(await notifications.deliveryStatus(noticeId)).toEqual(pending);
    now += 1;
    await recordActivity(store, now);
    await monitor.evaluate(sample(now, now));
    expect(await switches.read('sales')).toEqual(stopped);
  });

  it('検知記録の保存失敗は成功扱いせず、再送で停止と通知予定を確定する', async () => {
    const store = new MemoryCostGuardStore();
    await recordActivity(store, initialTime - 14 * day);
    const switches = new CostGuardSwitches(store, () => initialTime);
    await switches.changeManual('sales', 'on', 'off', null, 'admin', 'release');
    const notifications = new CostGuardNotifications(store, { send: vi.fn(async () => {}) }, () => initialTime);
    const monitor = new CostGuardMonitor(switches, notifications, () => initialTime);
    vi.spyOn(store, 'transact').mockRejectedValueOnce(new Error('store unavailable'));
    const stale = sample(initialTime, initialTime - 14 * day);
    await expect(monitor.evaluate(stale)).rejects.toThrow();
    expect((await switches.read('sales')).state).toBe('on');
    expect(await notifications.deliveryStatus('stop:sales:absence-sample:adminAbsence:all')).toBeUndefined();
    await expect(monitor.evaluate(stale)).resolves.toMatchObject([{ code: 'adminAbsence' }]);
    expect((await switches.read('sales')).state).toBe('off');
    expect(await notifications.deliveryStatus('stop:sales:absence-sample:adminAbsence:all'))
      .toMatchObject({ email: { delivered: false } });
  });

  it('時計の巻き戻りで活動時刻が未来になると停止成功と報告しない', async () => {
    const store = new MemoryCostGuardStore();
    await recordActivity(store, initialTime - 14 * day);
    const switches = new CostGuardSwitches(store, () => initialTime);
    await switches.changeManual('sales', 'on', 'off', null, 'admin', 'release');
    const notifications = new CostGuardNotifications(store, { send: vi.fn(async () => {}) }, () => initialTime);
    const monitor = new CostGuardMonitor(switches, notifications, () => initialTime);
    await recordActivity(store, initialTime + 1);
    await expect(monitor.evaluate(sample(initialTime, initialTime + 1)))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect((await switches.read('sales')).state).toBe('on');
  });

  it.each(['on', 'off'] as const)('管理操作との競合後は最新の %s と revision で再判定する', async (state) => {
    const revisions = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    const transactions: TransactWriteCommand[] = [];
    let reads = 0;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand && command.input.Key?.pk === salesActivityKey.pk) {
        return { Item: { lastActivityAtMs: initialTime - 14 * day, revision: '33333333-3333-4333-8333-333333333333' } };
      }
      if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
        const index = Math.min(reads++, 1);
        return { Item: { switch: 'sales', state: index === 0 ? 'on' : state, revision: revisions[index] } };
      }
      if (command instanceof TransactWriteCommand) {
        transactions.push(command);
        if (transactions.length === 1) throw new TransactionCanceledException({
          message: 'conflict', $metadata: {}, CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
        });
      }
      return {};
    });
    const store = new DynamoCostGuardStore('switches', { send } as unknown as DynamoDBDocumentClient);
    const switches = new CostGuardSwitches(store, () => initialTime);
    const result = await switches.stop('sales', 'absence', 'adminAbsence');
    expect(reads).toBe(2);
    const writes = transactions[1].input.TransactItems!;
    const switchWrite = writes.find((item) => item.Put?.Item?.pk === 'FEATURE_SWITCH')?.Put;
    const audit = writes.find((item) => item.Put?.Item?.pk === 'AUDIT#sales')?.Put;
    if (state === 'on') {
      expect(switchWrite).toMatchObject({
        ConditionExpression: 'attribute_exists(#pk) AND #revision = :revision AND #state = :state',
        ExpressionAttributeValues: { ':revision': revisions[1], ':state': 'on' },
        Item: { state: 'off', revision: result.revision },
      });
      expect(audit?.Item).toMatchObject({ reason: 'incident', changedBy: 'auto', revision: result.revision });
    } else {
      expect(switchWrite).toBeUndefined();
      expect(audit).toBeUndefined();
    }
    expect(writes.some((item) => String(item.Put?.Item?.pk).startsWith('GUARD_DETECTION#sales'))).toBe(true);
  });

  it('競合が再試行上限まで続けば停止成功と報告しない', async () => {
    let attempts = 0;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand && command.input.Key?.pk === salesActivityKey.pk) {
        return { Item: { lastActivityAtMs: initialTime - 14 * day, revision: '33333333-3333-4333-8333-333333333333' } };
      }
      if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
        return { Item: { switch: 'sales', state: 'on', revision: '11111111-1111-4111-8111-111111111111' } };
      }
      if (command instanceof TransactWriteCommand) {
        attempts++;
        throw new TransactionCanceledException({
          message: 'conflict', $metadata: {}, CancellationReasons: [{ Code: 'TransactionConflict' }],
        });
      }
      return {};
    });
    const store = new DynamoCostGuardStore('switches', { send } as unknown as DynamoDBDocumentClient);
    const switches = new CostGuardSwitches(store, () => initialTime);
    await expect(switches.stop('sales', 'absence', 'adminAbsence'))
      .rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(attempts).toBe(8);
  });
});
