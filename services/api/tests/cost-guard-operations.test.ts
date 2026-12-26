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
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { costGuardKey, type GuardCostLedger } from '../src/integrations/cost-guard-ledger.js';
import { DynamoCostGuardStore, MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

async function setup() {
  let now = Date.UTC(2026, 11, 15, 12);
  const store = new MemoryCostGuardStore();
  const switches = new CostGuardSwitches(store, () => now);
  for (const feature of ['call', 'occupation', 'chatFree', 'chatPaid', 'sales'] as const) {
    await switches.changeManual(feature, 'on', 'off', null, 'admin', 'recovery');
  }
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

  it('原価監視の5分喪失だけでは停止せず、重大通知を永続化する', async () => {
    const f = await setup();
    expect(await f.monitor.evaluate({ ...f.sample(), lastEvaluationAtMs: f.now - 300_000 })).toEqual([]);
    expect((await f.switches.read('call')).state).toBe('on');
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
    await expect(f.monitor.evaluate(sample)).resolves.toMatchObject([{ feature: 'call', code: 'safetyFailure' }]);
    await f.notifications.deliver('monitor:sample');
    expect(f.send).toHaveBeenCalledTimes(1);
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
