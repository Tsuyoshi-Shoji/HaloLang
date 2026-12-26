import { salesActivityKey } from '../src/integrations/cost-guard-admin-activity.js';
import { generateKeyPairSync } from 'node:crypto';
import { GuardCallPermitIssuer, GuardCallPermitVerifier } from '../src/integrations/cost-guard-call-permit.js';
import { describe, expect, it, vi } from 'vitest';
import type { GuardCallReservation, GuardFeature } from '../src/domain/cost-guard.js';
import { CostGuardCalls } from '../src/integrations/cost-guard-calls.js';
import { CostGuardChat } from '../src/integrations/cost-guard-chat.js';
import { CostGuardMonitor, type GuardMonitorSample } from '../src/integrations/cost-guard-monitor.js';
import { CostGuardNotifications } from '../src/integrations/cost-guard-notifications.js';
import { classifyGuardRoute } from '../src/integrations/cost-guard-routes.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { costGuardKey } from '../src/integrations/cost-guard-ledger.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

const aiFeatures = ['call', 'occupation', 'chatFree', 'chatPaid'] as const;

async function fixture() {
  let now = Date.UTC(2026, 11, 15, 12);
  const store = new MemoryCostGuardStore();
  const switches = new CostGuardSwitches(store, () => now);
  for (const feature of aiFeatures) await switches.changeManual(feature, 'on', 'off', null, 'admin', 'recovery');
  let plan: 'free' | 'premium' = 'free';
  await store.transact(async (tx) => {
    await tx.get(salesActivityKey);
    tx.put(salesActivityKey, { lastActivityAtMs: now });
  });
  const chat = new CostGuardChat(store, switches, {
    read: async () => ({
      plan, verifiedAtMs: now, expiresAtMs: plan === 'free' ? null : now + 86_400_000,
      firstTokenAtMs: now - 86_400_000,
    }),
  }, async () => ({
    microyen: 100, pricingRevision: 'price-1', budget: { dayMicroyen: 1_000_000, monthMicroyen: 1_000_000 },
  }), () => now);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const permitIssuer = new GuardCallPermitIssuer('test-key', privateKey, () => now);
  const permitVerifier = new GuardCallPermitVerifier([{ keyId: 'test-key', publicKey }], () => now);
  const calls = new CostGuardCalls(store, {
    clock: () => now, switches, permitVerifier, leaseMs: 30_000, stopMarginMs: 1000,
    entitlement: { premium: async () => ({ entitled: true, expiresAtMs: now + 86_400_000, verifiedAtMs: now }) },
    pricing: async () => ({
      revision: 'price-1', microyenPerMinute: 60_000, setupMicroyen: 100,
      budget: { dayMicroyen: 1_000_000_000_000, monthMicroyen: 1_000_000_000_000 },
    }),
  });
  let sequence = 0;
  const reserveChat = (as: 'free' | 'premium', occupation = false) => {
    plan = as;
    return chat.reserve({
      device: { deviceId: `${as}-device`, platform: 'android' }, requestId: `request-${sequence++}`,
      operationId: `chat-${sequence}`, settingsFingerprint: 'settings', occupation,
    });
  };
  const reserveCall = (occupation = false) => {
    const device = { deviceId: `call-device-${occupation}`, platform: 'android' as const };
    const { callId, permit } = permitIssuer.issue(device);
    return calls.reserve({
      device, callId, permit, operationId: `call-${sequence++}`, ownerId: 'relay',
      settingsFingerprint: 'settings', occupation, requestedMs: 60_000,
    });
  };
  const mutation = (record: GuardCallReservation) => ({
    device: record.device, reservationId: record.reservationId, operationId: `operation-${sequence++}`,
    expectedRevision: record.revision, fence: record.fence,
  });
  return {
    store, switches, chat, calls, reserveChat, reserveCall, mutation,
    get now() { return now; }, set now(value: number) { now = value; },
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
const paths: Record<string, (f: Fixture) => Promise<unknown>> = {
  freeChat: (f) => f.reserveChat('free'),
  paidChat: (f) => f.reserveChat('premium'),
  paidOccupationChat: (f) => f.reserveChat('premium', true),
  call: (f) => f.reserveCall(),
  occupationCall: (f) => f.reserveCall(true),
};

describe('機能別停止スイッチの影響範囲', () => {
  it.each([
    ['chatFree', ['freeChat']],
    ['chatPaid', ['paidChat', 'paidOccupationChat']],
    ['occupation', ['paidOccupationChat', 'occupationCall']],
    ['call', ['call', 'occupationCall']],
    ['sales', []],
  ] as const)('%s の停止は対象経路だけを止め、他の経路を止めない', async (feature, paused) => {
    const f = await fixture();
    await f.switches.stop(feature as GuardFeature, `incident-${feature}`, 'aiFailure');
    for (const [name, attempt] of Object.entries(paths)) {
      if ((paused as readonly string[]).includes(name)) {
        await expect(attempt(f), name).rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
      } else {
        await expect(attempt(f), name).resolves.toMatchObject({ phase: 'reserved' });
      }
    }
  });

  it('通話停止中も稼働中通話の停止要求・精算とチャットの精算は拒否しない', async () => {
    const f = await fixture();
    const reserved = await f.reserveCall();
    const connecting = await f.calls.markConnecting(f.mutation(reserved));
    const active = await f.calls.confirmStarted({ ...f.mutation(connecting), connectedAtMs: f.now });
    const chat = await f.reserveChat('premium');
    await f.switches.stop('call', 'incident-call', 'safetyFailure');
    await f.switches.stop('chatPaid', 'incident-chat', 'aiFailure');
    const stopping = await f.calls.requestStop(f.mutation(active));
    f.now += 10_000;
    const settled = await f.calls.settle({
      ...f.mutation(stopping),
      proof: { kind: 'disconnected', connectedAtMs: f.now - 10_000, disconnectedAtMs: f.now, measuredElapsedMs: 10_000 },
      actualMicroyen: 1_000,
    });
    expect(settled).toMatchObject({ phase: 'settled', slotsReleased: true });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 0 });
    await expect(f.chat.settle({
      device: chat.device, reservationId: chat.reservationId, operationId: 'settle-chat',
      expectedRevision: chat.revision, providerStopped: true, actualMicroyen: 0,
    })).resolves.toMatchObject({ phase: 'settled' });
  });

  it('監視の自動停止は正常な集計が続いても自動再開せず、責任者の復旧操作だけで再開する', async () => {
    const f = await fixture();
    const notifications = new CostGuardNotifications(f.store, { send: vi.fn(async () => {}) }, () => f.now);
    const monitor = new CostGuardMonitor(f.switches, notifications, () => f.now);
    const sample = (id: string, dayCostMicroyen: number): GuardMonitorSample => ({
      sampleId: id, measuredAtMs: f.now, lastEvaluationAtMs: f.now,
      monthlyBudgetMicroyen: 60_000_000_000, dayCostMicroyen, monthCostMicroyen: dayCostMicroyen,
      freeDayCostMicroyen: 0, previousDayCallMicroyen: 0, previousDayCallMs: 0, runDailyChecks: false,
      safetyFiveMinutes: { failures: 0, total: 0 }, aiTenMinutes: [],
      tokenIssuesOneHour: 0, purchaseFailuresOneHour: 0, lastAdminOrMonitoringAtMs: f.now,
    });
    await monitor.evaluate(sample('runaway', 12_000_000_001));
    f.now += 2 * 86_400_000;
    expect(await monitor.evaluate(sample('normal', 0))).toEqual([]);
    for (const feature of aiFeatures) {
      const current = await f.switches.read(feature);
      expect(current, feature).toMatchObject({ state: 'off' });
      await expect(f.switches.changeManual(feature, 'on', 'off', current.revision, 'admin', 'maintenance'))
        .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      await expect(f.switches.changeManual(feature, 'on', 'off', current.revision, 'auto', 'recovery'))
        .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    }
    await expect(f.reserveChat('free')).rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
    const chatFree = await f.switches.read('chatFree');
    await f.switches.changeManual('chatFree', 'on', 'off', chatFree.revision, 'admin', 'recovery');
    await expect(f.reserveChat('free')).resolves.toMatchObject({ phase: 'reserved' });
    await expect(f.reserveCall()).rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
  });
});

describe('停止スイッチを適用する経路の分類', () => {
  it('既存購入の照会・復元・ストア通知・問い合わせ・削除請求・端末登録は停止スイッチで止めない', () => {
    for (const route of [
      'GET /v1/billing/catalog', 'GET /v1/billing/entitlement', 'POST /v1/billing/purchases',
      'POST /v1/billing/plan-change-intents', 'POST /v1/billing/plan-change-intents/awaiting-store',
      'POST /v1/billing/notifications/apple', 'POST /v1/billing/notifications/google',
      'OPTIONS /v1/public/contact', 'POST /v1/public/contact', 'POST /v1/privacy-request-codes',
      'POST /v1/privacy-request-confirmations', 'POST /v1/device/challenges', 'POST /v1/device/tokens',
      'POST /v1/ai-reports',
    ]) {
      const [method, path] = route.split(' ');
      expect(classifyGuardRoute(method, path), route).toEqual({ kind: 'notSwitchGated' });
    }
  });

  it('生成・通話開始は停止対象とし、通話の終了・取消は停止中も通す', () => {
    expect(classifyGuardRoute('POST', '/v1/chat/responses')).toMatchObject({
      kind: 'generation', features: ['chatFree', 'chatPaid', 'occupation'],
    });
    expect(classifyGuardRoute('POST', '/v1/calls')).toMatchObject({ kind: 'callStart', features: ['call', 'occupation'] });
    expect(classifyGuardRoute('POST', '/v1/calls/abc/end')).toEqual({ kind: 'stopOrSettle' });
    expect(classifyGuardRoute('POST', '/v1/calls/abc/turns/t1/cancel')).toEqual({ kind: 'stopOrSettle' });
  });

  it('未登録・メソッド違い・部分一致の経路は分類せず、停止除外として扱わない', () => {
    expect(classifyGuardRoute('GET', '/v1/chat/responses')).toBeUndefined();
    expect(classifyGuardRoute('POST', '/v1/billing/entitlement')).toBeUndefined();
    expect(classifyGuardRoute('POST', '/v1/calls/abc/end/extra')).toBeUndefined();
    expect(classifyGuardRoute('POST', '/v1/new-generation')).toBeUndefined();
  });
});
