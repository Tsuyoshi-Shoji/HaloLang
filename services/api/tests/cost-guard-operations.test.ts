import { createHash } from 'node:crypto';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { jstPeriod } from '../src/domain/cost-guard.js';
import {
  CostGuardChat, type GuardChatMutation, type GuardChatReservation,
} from '../src/integrations/cost-guard-chat.js';
import { guardStopDecisions, CostGuardMonitor, type GuardMonitorSample } from '../src/integrations/cost-guard-monitor.js';
import { CostGuardNotifications, type GuardNoticeSender } from '../src/integrations/cost-guard-notifications.js';
import { CostGuardPricing } from '../src/integrations/cost-guard-pricing.js';
import { CostGuardAccounting } from '../src/integrations/cost-guard-accounting.js';
import { salesActivityKey } from '../src/integrations/cost-guard-admin-activity.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { costGuardKey, type GuardCostLedger } from '../src/integrations/cost-guard-ledger.js';
import { DynamoCostGuardStore, MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

async function setup() {
  let now = Date.UTC(2026, 11, 15, 12);
  const store = new MemoryCostGuardStore();
  const switches = new CostGuardSwitches(store, () => now);
  for (const feature of ['call', 'occupation', 'chatFree', 'chatPaid', 'sales'] as const) {
    await switches.changeManual(feature, 'on', 'off', null, 'admin', 'release');
  }
  await store.transact(async (tx) => {
    await tx.get(salesActivityKey);
    tx.put(salesActivityKey, { lastActivityAtMs: now });
  });
  const send = vi.fn<GuardNoticeSender['send']>(async () => {});
  const notifications = new CostGuardNotifications(store, { send }, () => now);
  const monitor = new CostGuardMonitor(switches, notifications, () => now);
  const sample = (): GuardMonitorSample => ({
    sampleId: 'sample', measuredAtMs: now, lastEvaluationAtMs: now,
    monthlyBudgetMicroyen: 60_000_000_000, dayCostMicroyen: 0, monthCostMicroyen: 0,
    freeDayCostMicroyen: 0, previousDayCallMicroyen: 0, previousDayCallMs: 0,
    runDailyChecks: false, safetyFiveMinutes: { failures: 0, total: 0 }, aiTenMinutes: [],
    tokenIssuesOneHour: 0, purchaseFailuresOneHour: 0, lastAdminOrMonitoringAtMs: now,
  });
  return {
    store, switches, notifications, monitor, send, sample,
    get now() { return now; }, set now(value: number) { now = value; },
  };
}

describe('原価停止の閾値・監視・通知', () => {
  it('管理者の無活動14日直前・境界と不正・未来の活動時刻を区別する', async () => {
    const f = await setup();
    const fourteenDays = 14 * 86_400_000;
    expect(guardStopDecisions({ ...f.sample(), lastAdminOrMonitoringAtMs: f.now - fourteenDays + 1 }, f.now))
      .toEqual([]);
    expect(guardStopDecisions({ ...f.sample(), lastAdminOrMonitoringAtMs: f.now - fourteenDays }, f.now))
      .toMatchObject([{ feature: 'sales', code: 'adminAbsence' }]);
    for (const invalid of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER, f.now + 1, undefined]) {
      expect(() => guardStopDecisions({ ...f.sample(), lastAdminOrMonitoringAtMs: invalid as number }, f.now)).toThrow();
    }
  });

  it('不正な活動時刻は重大通知して失敗を返し、他の検知済み停止は妨げない', async () => {
    const f = await setup();
    await expect(f.monitor.evaluate({
      ...f.sample(), lastAdminOrMonitoringAtMs: f.now + 1,
      safetyFiveMinutes: { failures: 5, total: 20 },
    })).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect((await f.switches.read('call')).state).toBe('off');
    await f.notifications.deliver('admin-activity:sample');
    expect(f.send).toHaveBeenCalledWith(
      'email', expect.objectContaining({ code: 'adminActivityUnavailable', feature: 'sales' }),
      'admin-activity:sample:email', expect.any(AbortSignal),
    );
    expect(f.send).not.toHaveBeenCalledWith(
      'sms', expect.objectContaining({ code: 'adminActivityUnavailable' }),
      'admin-activity:sample:sms', expect.any(AbortSignal),
    );
  });

  it.each(['missing', 'future', 'invalid', 'readFailure', 'writeFailure'] as const)(
    '14日無活動停止の%sでは成功せず重大通知を試みる', async (failure) => {
      const f = await setup();
      const old = f.now - 14 * 86_400_000;
      await f.store.transact(async (tx) => {
        await tx.get(salesActivityKey);
        if (failure === 'missing') tx.delete(salesActivityKey);
        else {
          tx.put(salesActivityKey, { lastActivityAtMs: failure === 'future' ? f.now + 1 : failure === 'invalid' ? -1 : old });
        }
      });
      if (failure === 'readFailure') {
        const read = f.store.read.bind(f.store);
        vi.spyOn(f.store, 'read').mockImplementation((key) =>
          key.pk === salesActivityKey.pk ? Promise.reject(new Error('read failed')) : read(key));
      }
      if (failure === 'writeFailure') {
        const transact = f.store.transact.bind(f.store);
        vi.spyOn(f.store, 'transact').mockRejectedValueOnce(new Error('write failed'))
          .mockImplementation((action) => transact(action));
      }
      await expect(f.monitor.evaluate(f.sample()))
        .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      expect((await f.switches.read('sales')).state).toBe('on');
      await f.notifications.deliver('admin-activity:sample');
      expect(f.send).toHaveBeenCalledOnce();
      expect(f.send.mock.calls[0]?.[0]).toBe('email');
    },
  );

  it('14日境界の停止は活動・状態revisionの条件と監査・検知・通知を同時に確定する', async () => {
    const now = Date.UTC(2026, 11, 15);
    const revision = '11111111-1111-4111-8111-111111111111';
    const transactions: TransactWriteCommand[] = [];
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
        return { Item: { switch: 'sales', state: 'on', revision } };
      }
      if (command instanceof GetCommand && command.input.Key?.pk === salesActivityKey.pk) {
        return { Item: { lastActivityAtMs: now - 14 * 86_400_000, revision } };
      }
      if (command instanceof TransactWriteCommand) transactions.push(command);
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    const switches = new CostGuardSwitches(store, () => now);
    const result = await switches.stop('sales', 'absence', 'adminAbsence');
    expect(result.state).toBe('off');
    const items = transactions[0].input.TransactItems!;
    expect(items.find((item) => item.ConditionCheck?.Key?.pk === salesActivityKey.pk)?.ConditionCheck)
      .toMatchObject({ ExpressionAttributeValues: { ':revision': revision, ':lastActivityAtMs': now - 14 * 86_400_000 } });
    expect(items.find((item) => item.Put?.Item?.pk === 'FEATURE_SWITCH')?.Put)
      .toMatchObject({ ExpressionAttributeValues: { ':revision': revision, ':state': 'on' }, Item: { state: 'off' } });
    expect(items.find((item) => item.Put?.Item?.pk === 'AUDIT#sales')?.Put?.Item)
      .toMatchObject({ revision: result.revision, reason: 'incident', changedBy: 'auto' });
    expect(items.some((item) => String(item.Put?.Item?.pk).startsWith('GUARD_DETECTION#sales'))).toBe(true);
    expect(items.some((item) => String(item.Put?.Item?.pk).startsWith('COST_GUARD#NOTICE#'))).toBe(true);
  });

  it('活動更新とのrevision競合後は再読込し新しい活動があれば停止しない', async () => {
    const now = Date.UTC(2026, 11, 15);
    const revision = '11111111-1111-4111-8111-111111111111';
    const transactions: TransactWriteCommand[] = [];
    let activityReads = 0;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
        return { Item: { switch: 'sales', state: 'on', revision } };
      }
      if (command instanceof GetCommand && command.input.Key?.pk === salesActivityKey.pk) {
        const updated = activityReads++ > 0;
        return { Item: {
          lastActivityAtMs: updated ? now : now - 14 * 86_400_000,
          revision: updated ? '22222222-2222-4222-8222-222222222222' : revision,
        } };
      }
      if (command instanceof TransactWriteCommand) {
        transactions.push(command);
        if (transactions.length === 1) throw new TransactionCanceledException({
          message: 'conflict', $metadata: {}, CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
        });
      }
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    const result = await new CostGuardSwitches(store, () => now).stop('sales', 'absence', 'adminAbsence');
    expect(result.state).toBe('on');
    expect(activityReads).toBe(2);
    expect(transactions[1].input.TransactItems!.every((item) => item.ConditionCheck !== undefined)).toBe(true);
  });

  it('古い標本でも新しい活動が確認できれば停止決定として報告しない', async () => {
    const f = await setup();
    await f.store.transact(async (tx) => {
      await tx.get(salesActivityKey);
      tx.put(salesActivityKey, { lastActivityAtMs: f.now });
    });
    expect(await f.monitor.evaluate({
      ...f.sample(), lastAdminOrMonitoringAtMs: f.now - 14 * 86_400_000,
    })).toEqual([]);
    expect((await f.switches.read('sales')).state).toBe('on');
  });

  it('標本が新しくても保存された活動が14日を経過していれば販売を停止する', async () => {
    const f = await setup();
    await f.store.transact(async (tx) => {
      await tx.get(salesActivityKey);
      tx.put(salesActivityKey, { lastActivityAtMs: f.now - 14 * 86_400_000 });
    });
    expect(await f.monitor.evaluate(f.sample())).toMatchObject([{ feature: 'sales', code: 'adminAbsence' }]);
    expect((await f.switches.read('sales')).state).toBe('off');
  });

  it('無活動検知の再送は手動変更を上書きせず現在の状態を返す', async () => {
    const f = await setup();
    await f.store.transact(async (tx) => {
      await tx.get(salesActivityKey);
      tx.put(salesActivityKey, { lastActivityAtMs: f.now - 14 * 86_400_000 });
    });
    expect(await f.monitor.evaluate(f.sample())).toMatchObject([{ feature: 'sales', code: 'adminAbsence' }]);
    const stopped = await f.switches.read('sales');
    const reopened = await f.switches.changeManual('sales', 'on', 'off', stopped.revision, 'admin', 'recovery');
    expect(await f.monitor.evaluate(f.sample())).toEqual([]);
    expect(await f.switches.read('sales')).toEqual(reopened);
  });

  it('購入失敗検知の再送でも古い停止結果を現在の状態として報告しない', async () => {
    const f = await setup();
    const sample = { ...f.sample(), purchaseFailuresOneHour: 6 };
    expect(await f.monitor.evaluate(sample)).toMatchObject([{ feature: 'sales', code: 'purchaseFailure' }]);
    const stopped = await f.switches.read('sales');
    const reopened = await f.switches.changeManual('sales', 'on', 'off', stopped.revision, 'admin', 'recovery');
    expect(await f.monitor.evaluate(sample)).toEqual([]);
    expect(await f.switches.read('sales')).toEqual(reopened);
  });

  it('検知再送中の管理変更は読取条件競合で再判定する', async () => {
    const now = Date.UTC(2026, 11, 15);
    const revisions = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    const transactions: TransactWriteCommand[] = [];
    let switchReads = 0;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
        const index = Math.min(switchReads++, 1);
        return { Item: { switch: 'sales', state: index === 0 ? 'on' : 'off', revision: revisions[index] } };
      }
      if (command instanceof GetCommand && command.input.Key?.pk === 'GUARD_DETECTION#sales') {
        return { Item: { revision: revisions[0], result: { state: 'off' } } };
      }
      if (command instanceof TransactWriteCommand) {
        transactions.push(command);
        if (transactions.length === 1) throw new TransactionCanceledException({
          message: 'conflict', $metadata: {}, CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
        });
      }
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    const result = await new CostGuardSwitches(store, () => now).stop('sales', 'same', 'purchaseFailure');
    expect(result).toMatchObject({ state: 'off', revision: revisions[1] });
    expect(transactions).toHaveLength(2);
    expect(transactions[1].input.TransactItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ ConditionCheck: expect.objectContaining({
        Key: { pk: 'FEATURE_SWITCH', sk: 'sales' },
        ExpressionAttributeValues: { ':revision': revisions[1], ':state': 'off' },
      }) }),
    ]));
    expect(transactions[1].input.TransactItems!.every((item) => item.ConditionCheck)).toBe(true);
  });

  it('revision競合が続いて再試行上限に達した場合は成功扱いせず通知する', async () => {
    const now = Date.UTC(2026, 11, 15);
    const revision = '11111111-1111-4111-8111-111111111111';
    let writes = 0;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
        return { Item: { switch: 'sales', state: 'on', revision } };
      }
      if (command instanceof GetCommand && command.input.Key?.pk === salesActivityKey.pk) {
        return { Item: { lastActivityAtMs: now - 14 * 86_400_000, revision } };
      }
      if (command instanceof TransactWriteCommand) {
        writes++;
        if (command.input.TransactItems?.some((item) => item.Put?.Item?.pk === 'FEATURE_SWITCH')) {
          throw new TransactionCanceledException({
            message: 'conflict', $metadata: {}, CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
          });
        }
      }
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    const switches = new CostGuardSwitches(store, () => now);
    const notifications = new CostGuardNotifications(store, { send: async () => {} }, () => now);
    const sample = (await setup()).sample();
    await expect(new CostGuardMonitor(switches, notifications, () => now).evaluate({
      ...sample, measuredAtMs: now, lastEvaluationAtMs: now,
      lastAdminOrMonitoringAtMs: now - 14 * 86_400_000,
    })).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(writes).toBe(9);
  });

  it('自動監視の実行は管理者の明示的な監視確認を更新しない', async () => {
    const f = await setup();
    await f.store.transact(async (tx) => {
      await tx.get(salesActivityKey);
      tx.put(salesActivityKey, { lastActivityAtMs: f.now });
    });
    const before = await f.store.read(salesActivityKey);
    f.now += 60_000;
    await f.monitor.evaluate(f.sample());
    expect(await f.store.read(salesActivityKey)).toEqual(before);
  });

  it.each(['on', 'off'] as const)('sales の管理操作との競合後は最新状態 %s を再読込して判断する', async (state) => {
    const revisions = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    const transactions: TransactWriteCommand[] = [];
    let reads = 0;
    const send = vi.fn(async (command: unknown) => {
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
    const switches = new CostGuardSwitches(store, () => Date.UTC(2026, 11, 15));
    const result = await switches.stop('sales', 'purchase-failure', 'purchaseFailure');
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
      expect(result).toMatchObject({ state: 'off', revision: revisions[1] });
    }
    expect(writes.some((item) => String(item.Put?.Item?.pk).startsWith('GUARD_DETECTION#sales'))).toBe(true);
  });

  it('20件未満、20%・30%ちょうどでは停止せず、それを超えた窓だけ停止する', async () => {
    const f = await setup();
    expect(guardStopDecisions({
      ...f.sample(), safetyFiveMinutes: { failures: 19, total: 19 },
      aiTenMinutes: [{ feature: 'call', failures: 6, total: 20 }],
    }, f.now)).toEqual([]);
    expect(guardStopDecisions({
      ...f.sample(), safetyFiveMinutes: { failures: 4, total: 20 },
    }, f.now)).toEqual([]);
    expect(guardStopDecisions({
      ...f.sample(), safetyFiveMinutes: { failures: 5, total: 20 },
      aiTenMinutes: [{ feature: 'chatPaid', failures: 7, total: 20 }],
    }, f.now)).toMatchObject([
      { feature: 'call', code: 'safetyFailure' }, { feature: 'chatPaid', code: 'aiFailure' },
    ]);
  });

  it('日次原価・月次80%と100%・購入失敗の境界を区別する', async () => {
    const f = await setup();
    expect(guardStopDecisions({
      ...f.sample(), dayCostMicroyen: 12_000_000_000, freeDayCostMicroyen: 1_000_000_000,
      purchaseFailuresOneHour: 5, tokenIssuesOneHour: 500,
    }, f.now)).toEqual([]);
    expect(guardStopDecisions({
      ...f.sample(), monthCostMicroyen: 48_000_000_000,
    }, f.now)).toMatchObject([{ feature: 'chatFree', code: 'monthlyCost', severity: 'warning' }]);
    expect(guardStopDecisions({
      ...f.sample(), monthCostMicroyen: 60_000_000_000,
    }, f.now)).toHaveLength(5);
    expect(guardStopDecisions({
      ...f.sample(), purchaseFailuresOneHour: 6,
    }, f.now)).toMatchObject([{ feature: 'sales', code: 'purchaseFailure' }]);
  });

  it('購入失敗検知の再送は手動復旧後に古い停止判断を返さない', async () => {
    const f = await setup();
    const sample = { ...f.sample(), purchaseFailuresOneHour: 6 };
    expect(await f.monitor.evaluate(sample))
      .toMatchObject([{ feature: 'sales', code: 'purchaseFailure' }]);
    const stopped = await f.switches.read('sales');
    const reopened = await f.switches.changeManual(
      'sales', 'on', 'off', stopped.revision, 'admin', 'recovery',
    );
    expect(await f.monitor.evaluate(sample)).toEqual([]);
    expect(await f.switches.read('sales')).toEqual(reopened);
  });

  it('原価監視の5分喪失はAI機能を停止し、復旧根拠の検証実装まで解除しない', async () => {
    const f = await setup();
    const result = await f.monitor.evaluate({ ...f.sample(), lastEvaluationAtMs: f.now - 300_000 });
    expect(result.filter((item) => item.code === 'monitorLost')).toHaveLength(4);
    for (const feature of ['chatFree', 'chatPaid', 'occupation', 'call'] as const) {
      const stopped = await f.switches.read(feature);
      expect(stopped).toMatchObject({ state: 'off', causes: [expect.objectContaining({ code: 'monitorLost' })] });
      await expect(f.switches.changeManual(feature, 'on', 'off', stopped.revision, 'admin', 'recovery'))
        .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      await expect(f.switches.changeManual(feature, 'off', 'off', stopped.revision, 'admin', 'maintenance'))
        .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    }
    expect(await f.monitor.evaluate(f.sample())).toEqual([]);
    expect((await new CostGuardSwitches(f.store, () => f.now).read('call')).state).toBe('off');
    await f.notifications.deliver('monitor:sample');
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls).toEqual(expect.arrayContaining([
      ['email', expect.objectContaining({ code: 'monitorLost', severity: 'critical' }), 'monitor:sample:email', expect.any(AbortSignal)],
    ]));
  });

  it('監視喪失の通知保存が失敗しても検出済みの停止を実行し、失敗を返す', async () => {
    const f = await setup();
    vi.spyOn(f.notifications, 'enqueue').mockRejectedValueOnce(new Error('store unavailable'));
    const sample = {
      ...f.sample(), lastEvaluationAtMs: f.now - 300_000,
      safetyFiveMinutes: { failures: 5, total: 20 },
    };
    await expect(f.monitor.evaluate(sample)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect((await f.switches.read('call')).state).toBe('off');
    await expect(f.monitor.evaluate(sample)).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ feature: 'call', code: 'safetyFailure' }),
      expect.objectContaining({ feature: 'call', code: 'monitorLost' }),
    ]));
    await f.notifications.deliver('monitor:sample');
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('監視喪失の停止保存が一部失敗した場合、他を停止して再試行で補う', async () => {
    const f = await setup();
    vi.spyOn(f.switches, 'stop').mockRejectedValueOnce(new Error('store unavailable'));
    const sample = { ...f.sample(), lastEvaluationAtMs: f.now - 300_000 };
    await expect(f.monitor.evaluate(sample)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect((await f.switches.read('call')).state).toBe('off');
    expect((await f.switches.read('chatFree')).state).toBe('on');
    await expect(f.monitor.evaluate(sample)).resolves.toHaveLength(4);
    expect((await f.switches.read('chatFree')).state).toBe('off');
  });

  it('一部の停止保存が失敗しても他の停止を試み、再送で不足分を補う', async () => {
    const f = await setup();
    const stop = vi.spyOn(f.switches, 'stop').mockRejectedValueOnce(new Error('store unavailable'));
    const sample = { ...f.sample(), monthCostMicroyen: 60_000_000_000 };
    await expect(f.monitor.evaluate(sample)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(stop).toHaveBeenCalledTimes(5);
    expect((await f.switches.read('chatFree')).state).toBe('on');
    expect((await f.switches.read('sales')).state).toBe('off');
    const sales = await f.switches.read('sales');
    await expect(f.monitor.evaluate(sample)).resolves.toHaveLength(5);
    expect((await f.switches.read('chatFree')).state).toBe('off');
    expect(await f.switches.read('sales')).toEqual(sales);
  });

  it('スイッチ停止と通知予定を同時確定し、再送・競合配送を重複させない', async () => {
    const f = await setup();
    const sample = { ...f.sample(), safetyFiveMinutes: { failures: 5, total: 20 } };
    await f.monitor.evaluate(sample);
    await f.monitor.evaluate(sample);
    expect((await f.switches.read('call')).state).toBe('off');
    const id = 'stop:call:sample:safetyFailure:all';
    await Promise.allSettled([f.notifications.deliver(id), f.notifications.deliver(id)]);
    expect(f.send).toHaveBeenCalledTimes(1);
    await f.notifications.deliver(id);
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('通知失敗はスイッチを再開せず、配送チャネル別に再試行する', async () => {
    const f = await setup();
    await f.switches.stop('call', 'failure', 'safetyFailure');
    f.send.mockRejectedValueOnce(new Error('mail unavailable'));
    await expect(f.notifications.deliver('stop:call:failure'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect((await f.switches.read('call')).state).toBe('off');
    f.now += 60_000;
    await f.notifications.deliver('stop:call:failure');
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('メール送信後の保存障害では同じ配送 ID で再試行する', async () => {
    const f = await setup();
    await f.switches.stop('call', 'failure', 'safetyFailure');
    const transact = f.store.transact.bind(f.store);
    vi.spyOn(f.store, 'transact')
      .mockImplementationOnce((action) => transact(action))
      .mockRejectedValueOnce(new Error('store unavailable'));
    const id = 'stop:call:failure';
    await expect(f.notifications.deliver(id)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.notifications.deliveryStatus(id)).toMatchObject({
      email: { delivered: false, attempts: 1 }, sms: null,
    });
    f.now += 30_000;
    await f.notifications.deliver(id);
    expect(f.send.mock.calls.map(([channel, , deliveryId]) => [channel, deliveryId])).toEqual([
      ['email', `${id}:email`], ['email', `${id}:email`],
    ]);
    expect(await f.notifications.deliveryStatus(id)).toMatchObject({
      email: { delivered: true, attempts: 2 }, sms: null,
    });
  });

  it('メール配送が中断信号を無視しても期限で打ち切る', async () => {
    const f = await setup();
    const send = vi.fn<GuardNoticeSender['send']>()
      .mockImplementationOnce(() => new Promise<void>(() => {}))
      .mockResolvedValue(undefined);
    const notifications = new CostGuardNotifications(f.store, { send }, () => f.now, 1);
    await notifications.enqueue('timeout', {
      code: 'monitorLost', severity: 'critical', occurredAtMs: f.now, values: {},
    });
    await expect(notifications.deliver('timeout'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][3].aborted).toBe(true);
    expect(await notifications.deliveryStatus('timeout')).toMatchObject({
      email: { delivered: false, attempts: 1 }, sms: null,
    });
  });

  it('存在しない通知を配送済みと扱わない', async () => {
    const f = await setup();
    await expect(f.notifications.deliver('missing'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('旧重大通知にSMSが残ってもメールのみ送信する', async () => {
    const f = await setup();
    const id = 'missing-sms';
    await f.notifications.enqueue(id, {
      code: 'monitorLost', severity: 'critical', occurredAtMs: f.now, values: {},
    });
    const key = costGuardKey(`NOTICE#${createHash('sha256').update(id).digest('hex')}`);
    await f.store.transact(async (tx) => {
      const item = await tx.get<Record<string, unknown>>(key);
      tx.put(key, { ...item, sms: { delivered: false, attempts: 0, notBeforeMs: f.now, leaseUntilMs: 0, leaseId: null } });
    });
    await expect(f.notifications.deliver(id)).resolves.toBeUndefined();
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0][0]).toBe('email');
  });

  it('配送後のリース失効は成功にせず、同じ配送IDで再試行する', async () => {
    const f = await setup();
    const id = 'lease-expired';
    await f.notifications.enqueue(id, {
      code: 'monitorLost', severity: 'warning', occurredAtMs: f.now, values: {},
    });
    f.send.mockImplementationOnce(async () => { f.now += 30_000; });
    await expect(f.notifications.deliver(id))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.notifications.deliveryStatus(id)).toMatchObject({
      email: { delivered: false, attempts: 1 },
    });
    await f.notifications.deliver(id);
    expect(f.send.mock.calls.map(([, , deliveryId]) => deliveryId))
      .toEqual([`${id}:email`, `${id}:email`]);
    expect(await f.notifications.deliveryStatus(id)).toMatchObject({
      email: { delivered: true, attempts: 2 },
    });
  });

  it('1.2円/分は警告、1.6円/分超過だけ通話停止し、古い集計では判断しない', async () => {
    const f = await setup();
    await f.monitor.evaluate({
      ...f.sample(), runDailyChecks: true, previousDayCallMs: 60_000, previousDayCallMicroyen: 1_600_000,
    });
    expect((await f.switches.read('call')).state).toBe('on');
    await f.notifications.deliver('call-cost:sample');
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(guardStopDecisions({
      ...f.sample(), runDailyChecks: true, previousDayCallMs: 60_000, previousDayCallMicroyen: 1_600_001,
    }, f.now)).toMatchObject([{ code: 'callUnitCost' }]);
    expect(() => guardStopDecisions({ ...f.sample(), measuredAtMs: f.now - 30_001 }, f.now)).toThrow();
  });
});

describe('単価・月次予算', () => {
  it('基盤原価の日割りは月合計に一致し、再送で重複計上しない', async () => {
    const f = await setup();
    f.now = Date.UTC(2026, 11, 31, 23);
    const accounting = new CostGuardAccounting(
      f.store, f.switches, f.notifications, async () => 60_000_000_000, () => f.now,
    );
    let total = 0;
    for (let day = 1; day <= 31; day++) {
      const date = `2026-12-${String(day).padStart(2, '0')}`;
      const amount = await accounting.recordBaseDay(date);
      expect(await accounting.recordBaseDay(date)).toBe(amount);
      total += amount;
    }
    expect(total).toBe(10_000_000_000);
    expect(await f.store.read<GuardCostLedger>(costGuardKey('COST#MONTH#2026-12')))
      .toMatchObject({ pools: { base: { used: 10_000_000_000, held: 0 } } });
    await accounting.recordBaseDay('2027-01-01');
    await accounting.dailyReport('2026-12-31');
    await f.notifications.deliver('daily:2026-12-31');
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send).toHaveBeenCalledWith(
      'email', expect.objectContaining({ code: 'dailyReport', severity: 'daily' }), 'daily:2026-12-31:email',
      expect.any(AbortSignal),
    );
  });

  it('未設定と未知モデルを拒否し、変更を監査して整数で見積もる', async () => {
    const f = await setup();
    const pricing = new CostGuardPricing(f.store, () => f.now);
    await expect(pricing.callPricing()).rejects.toThrow();
    const book = await pricing.configure({
      yenPerUsd: 150, callMicroyenPerMinute: 800_000, callSetupMicroyen: 100,
      models: { 'chat-model': { inputMicroyenPerMillionTokens: 150_000_000, outputMicroyenPerMillionTokens: 600_000_000 } },
    }, null, 'admin');
    expect(await pricing.estimateTokens('chat-model', 1000, 100)).toBe(210_000);
    await expect(pricing.estimateTokens('unknown', 1, 1)).rejects.toThrow();
    expect(await f.store.read({
      pk: 'AUDIT#costPricing', sk: `${new Date(f.now).toISOString()}#${book.revision}`,
    })).toMatchObject({ changedBy: 'admin', revision: book.revision });
    await pricing.calculateBudget({ paidMembers: 100, premiumMembers: 10, trialStarts: 5 });
    expect(await pricing.callPricing()).toMatchObject({
      budget: { monthMicroyen: 97_080_000_000, dayMicroyen: 19_416_000_000 },
    });
    f.now += 26 * 3_600_000 + 1;
    await expect(pricing.callPricing()).rejects.toThrow();
  });
});

describe('チャット利用枠の予約・開始・精算', () => {
  async function chatSetup(plan: 'free' | 'premium' = 'free') {
    const f = await setup();
    const read = vi.fn(async () => ({
      plan, verifiedAtMs: f.now, expiresAtMs: plan === 'free' ? null : f.now + 86_400_000,
      firstTokenAtMs: f.now - 86_400_000,
    }));
    const chat = new CostGuardChat(f.store, f.switches, { read }, async () => ({
      microyen: 100, pricingRevision: 'price-1',
      budget: { dayMicroyen: 1_000_000, monthMicroyen: 1_000_000 },
    }), () => f.now);
    let sequence = 0;
    const reserve = () => chat.reserve({
      device: { deviceId: 'device', platform: 'ios' }, requestId: `request-${sequence++}`,
      operationId: `reserve-${sequence}`, settingsFingerprint: 'settings', occupation: false,
    });
    const mutation = (record: GuardChatReservation): GuardChatMutation => ({
      device: record.device, reservationId: record.reservationId,
      expectedRevision: record.revision, operationId: `operation-${sequence++}`,
    });
    return { f, chat, reserve, mutation, read };
  }

  it('生成前の失敗は往復数を消費せず、開始した20往復のみ当日上限に数える', async () => {
    const { f, chat, reserve, mutation } = await chatSetup();
    const failed = await reserve();
    await chat.settle({ ...mutation(failed), providerStopped: true, actualMicroyen: 10 });
    for (let index = 0; index < 20; index++) {
      const started = await chat.startGeneration(mutation(await reserve()));
      await chat.settle({ ...mutation(started), providerStopped: true, actualMicroyen: 50 });
    }
    await expect(reserve()).rejects.toMatchObject({ code: 'USAGE_LIMITED' });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#DAY#${jstPeriod(f.now).day}`)))
      .toMatchObject({ pools: { free: { used: 1010, held: 0 } } });
    f.now = jstPeriod(f.now).dayEndMs;
    expect(await reserve()).toMatchObject({ phase: 'reserved' });
  });

  it('有料の予約も1分10件に含め、移動窓の境界ちょうどで再開する', async () => {
    const { f, chat, reserve, mutation } = await chatSetup('premium');
    for (let index = 0; index < 10; index++) {
      const started = await chat.startGeneration(mutation(await reserve()));
      await chat.settle({ ...mutation(started), providerStopped: true, actualMicroyen: 50 });
    }
    await expect(reserve()).rejects.toMatchObject({ code: 'USAGE_LIMITED', retryAfterSeconds: 60 });
    f.now += 59_999;
    await expect(reserve()).rejects.toMatchObject({ code: 'USAGE_LIMITED', retryAfterSeconds: 1 });
    f.now += 1;
    expect(await reserve()).toMatchObject({ phase: 'reserved' });
  });

  it('有料チャットも生成済みと予約中の合計で日次100往復を越えない', async () => {
    const { f, chat, reserve, mutation } = await chatSetup('premium');
    for (let index = 0; index < 100; index++) {
      const started = await chat.startGeneration(mutation(await reserve()));
      await chat.settle({ ...mutation(started), providerStopped: true, actualMicroyen: 50 });
      f.now += 6000;
    }
    await expect(reserve()).rejects.toMatchObject({ code: 'USAGE_LIMITED' });
  });

  it('期限切れ予約を勝手に解放せず、回収証跡後のみ返し、開始との競合を拒否する', async () => {
    const { f, chat, reserve, mutation } = await chatSetup();
    const reserved = await reserve();
    f.now = reserved.leaseUntilMs;
    await expect(chat.startGeneration(mutation(reserved))).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    const input = { ...mutation(reserved), providerStopped: true as const, actualMicroyen: 0 };
    const settled = await chat.reclaim(input);
    expect(await chat.reclaim(input)).toEqual(settled);
    expect(settled).toMatchObject({ phase: 'settled', startedAtMs: null });
  });

  it('生成前の停止・権利変更・検証不能を利用回数消費前に拒否する', async () => {
    const { f, chat, reserve, mutation, read } = await chatSetup('premium');
    const reserved = await reserve();
    await f.switches.stop('chatPaid', 'ai-error', 'aiFailure');
    await expect(chat.startGeneration(mutation(reserved))).rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
    read.mockRejectedValueOnce(new Error('store unknown'));
    await expect(reserve()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
  });
});
