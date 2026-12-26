import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/domain/api-error.js';
import { CostGuardError, type GuardFeature } from '../src/domain/cost-guard.js';
import {
  assertGuardRoute, createQwenSwitchDeps, guardFeaturesFor, toGuardApiError,
} from '../src/integrations/cost-guard-api-adapter.js';
import { classifyGuardRoute } from '../src/integrations/cost-guard-routes.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

const aiFeatures = ['call', 'occupation', 'chatFree', 'chatPaid'] as const;

async function switchesWith(on: readonly GuardFeature[]) {
  const store = new MemoryCostGuardStore();
  const switches = new CostGuardSwitches(store, () => Date.UTC(2026, 11, 25, 3));
  for (const feature of on) await switches.changeManual(feature, 'on', 'off', null, 'admin', 'recovery');
  return switches;
}

const failing = {
  assertAllowed: async () => { throw new Error('read failed'); },
  read: async () => { throw new Error('read failed'); },
};

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('拒否されませんでした。');
}

describe('CostGuard API アダプター', () => {
  it('CostGuardError を原因や閾値を含まない ApiError に変換し、不明な例外は 503 にする', () => {
    const paused = toGuardApiError(new CostGuardError('FEATURE_PAUSED', 503, undefined, 'call'));
    expect([paused.statusCode, paused.code, paused.retryAfterSeconds]).toEqual([503, 'FEATURE_PAUSED', undefined]);
    expect(paused.message).not.toMatch(/call|閾値|円/);
    const limited = toGuardApiError(new CostGuardError('USAGE_LIMITED', 429, 120));
    expect([limited.statusCode, limited.retryAfterSeconds]).toEqual([429, 120]);
    expect(toGuardApiError(new CostGuardError('USAGE_LIMITED', 429)).retryAfterSeconds).toBe(60);
    expect(toGuardApiError(new CostGuardError('CALL_CAPACITY', 503)).retryAfterSeconds).toBe(60);
    expect(toGuardApiError(new CostGuardError('STATE_CHANGED', 409)).statusCode).toBe(409);
    expect(toGuardApiError(new CostGuardError('TEMPORARILY_UNAVAILABLE', 503)).code).toBe('SERVICE_UNAVAILABLE');
    expect(toGuardApiError(new Error('x')).code).toBe('SERVICE_UNAVAILABLE');
  });

  it('プランと場面から必要なスイッチだけを選ぶ', () => {
    const chat = classifyGuardRoute('POST', '/v1/chat/responses')!;
    expect(guardFeaturesFor(chat, { plan: 'free', occupation: false })).toEqual(['chatFree']);
    expect(guardFeaturesFor(chat, { plan: 'standard', occupation: true })).toEqual(['chatPaid', 'occupation']);
    const turn = classifyGuardRoute('POST', '/v1/calls/abc/turns')!;
    expect(guardFeaturesFor(turn, { plan: 'premium', occupation: false })).toEqual(['call']);
    expect(guardFeaturesFor(classifyGuardRoute('POST', '/v1/feedback/daily/call')!,
      { plan: 'premium', occupation: false })).toEqual(['call']);
    expect(() => guardFeaturesFor(classifyGuardRoute('POST', '/v1/feedback/daily/chat')!,
      { plan: 'standard', occupation: true })).toThrow(ApiError);
    expect(() => guardFeaturesFor(chat, { plan: 'gold' as never, occupation: false })).toThrow(ApiError);
  });

  it('対象スイッチが on なら通し、どれか 1 つでも停止なら 503 FEATURE_PAUSED で拒否する', async () => {
    const all = await switchesWith(aiFeatures);
    await expect(assertGuardRoute(all, 'POST', '/v1/chat/responses',
      async () => ({ plan: 'standard', occupation: true }))).resolves.toMatchObject({ kind: 'generation' });

    const noOccupation = await switchesWith(['call', 'chatFree', 'chatPaid']);
    await expect(assertGuardRoute(noOccupation, 'POST', '/v1/chat/responses',
      async () => ({ plan: 'free', occupation: false }))).resolves.toBeDefined();
    const paused = await rejection(assertGuardRoute(noOccupation, 'POST', '/v1/chat/responses',
      async () => ({ plan: 'standard', occupation: true })));
    expect([paused.statusCode, paused.code]).toEqual([503, 'FEATURE_PAUSED']);

    const noCall = await switchesWith(['occupation', 'chatFree', 'chatPaid']);
    expect((await rejection(assertGuardRoute(noCall, 'POST', '/v1/calls',
      async () => ({ plan: 'premium', occupation: false })))).code).toBe('FEATURE_PAUSED');
    expect((await rejection(assertGuardRoute(noCall, 'POST', '/v1/calls/abc/turns',
      async () => ({ plan: 'premium', occupation: false })))).code).toBe('FEATURE_PAUSED');
  });

  it('全停止中でも停止・精算・購入照会・問い合わせ経路は判定せずに通す', async () => {
    const none = await switchesWith([]);
    const facts = async () => { throw new Error('呼ばれてはいけない'); };
    for (const [method, path] of [
      ['POST', '/v1/calls/abc/end'], ['POST', '/v1/calls/abc/turns/t1/cancel'],
      ['GET', '/v1/billing/entitlement'], ['POST', '/v1/billing/purchases'],
      ['POST', '/v1/public/contact'], ['POST', '/v1/privacy-request-codes'],
      ['GET', '/v1/occupations/nurse/scenes'], ['GET', '/health'],
    ] as const) {
      await expect(assertGuardRoute(none, method, path, facts), path).resolves.toBeDefined();
    }
  });

  it('読み取り失敗・プラン確定失敗・未分類経路は拒否する（fail closed）', async () => {
    expect((await rejection(assertGuardRoute(failing, 'POST', '/v1/chat/responses',
      async () => ({ plan: 'free', occupation: false })))).code).toBe('SERVICE_UNAVAILABLE');
    const all = await switchesWith(aiFeatures);
    expect((await rejection(assertGuardRoute(all, 'POST', '/v1/chat/responses',
      async () => { throw new Error('plan read failed'); }))).statusCode).toBe(503);
    expect((await rejection(assertGuardRoute(all, 'POST', '/v1/new-generation',
      async () => ({ plan: 'premium', occupation: false })))).statusCode).toBe(503);
  });

  it('不正なスイッチ値は停止扱いではなく 503 で拒否する', async () => {
    const store = new MemoryCostGuardStore();
    const switches = new CostGuardSwitches(store);
    await store.transact(async (transaction) => {
      await transaction.get({ pk: 'FEATURE_SWITCH', sk: 'chatFree' });
      transaction.put({ pk: 'FEATURE_SWITCH', sk: 'chatFree' }, { switch: 'chatFree', state: 'maybe' });
    });
    expect((await rejection(assertGuardRoute(switches, 'POST', '/v1/chat/responses',
      async () => ({ plan: 'free', occupation: false })))).code).toBe('SERVICE_UNAVAILABLE');
  });

  it('qwen 依存は on のときだけ true、停止は false、読み取り失敗と中断は例外にする', async () => {
    const signal = new AbortController().signal;
    const on = createQwenSwitchDeps(await switchesWith(aiFeatures));
    await expect(on.callEnabled(signal)).resolves.toBe(true);
    await expect(on.occupationEnabled(signal)).resolves.toBe(true);
    const off = createQwenSwitchDeps(await switchesWith(['chatFree', 'chatPaid']));
    await expect(off.callEnabled(signal)).resolves.toBe(false);
    await expect(off.occupationEnabled(signal)).resolves.toBe(false);
    await expect(createQwenSwitchDeps(failing).callEnabled(signal)).rejects.toBeInstanceOf(ApiError);
    const aborted = new AbortController();
    aborted.abort();
    await expect(on.callEnabled(aborted.signal)).rejects.toBeInstanceOf(ApiError);
  });
});
