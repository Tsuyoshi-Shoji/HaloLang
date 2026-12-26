import { describe, expect, it, vi } from 'vitest';
import { jstPeriod } from '../src/domain/cost-guard.js';
import { CostGuardChat } from '../src/integrations/cost-guard-chat.js';
import { costGuardKey } from '../src/integrations/cost-guard-ledger.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { MemoryCostGuardStore, type GuardStore } from '../src/repositories/cost-guard-store.js';

async function setup() {
  let now = Date.UTC(2026, 11, 15, 12);
  let expiresAtMs = now + 86_400_000;
  let pricingDelayMs = 0;
  let rateDelayMs = 0;
  const memory = new MemoryCostGuardStore();
  const store: GuardStore = {
    read: (key) => memory.read(key),
    transact: (action) => memory.transact((tx) => action({
      ...tx,
      get: async <T extends object>(key: { pk: string; sk: string }) => {
        const value = await tx.get<T>(key);
        if (key.pk.startsWith('COST_GUARD#CHAT_RATE#') && rateDelayMs) {
          now += rateDelayMs;
          rateDelayMs = 0;
        }
        return value;
      },
    })),
  };
  const switches = new CostGuardSwitches(store, () => now);
  await switches.changeManual('chatPaid', 'on', 'off', null, 'admin', 'recovery');
  const chat = new CostGuardChat(store, switches, {
    read: async () => ({ plan: 'premium', verifiedAtMs: now, expiresAtMs, firstTokenAtMs: now - 86_400_000 }),
  }, async () => {
    now += pricingDelayMs;
    return {
      microyen: 100, pricingRevision: 'price-1',
      budget: { dayMicroyen: 1_000_000, monthMicroyen: 1_000_000 },
    };
  }, () => now);
  const device = { deviceId: 'device', platform: 'ios' as const };
  const reserve = () => chat.reserve({
    device, requestId: 'request', operationId: 'reserve', settingsFingerprint: 'settings', occupation: false,
  });
  return {
    chat, switches, memory, device, reserve,
    get now() { return now; },
    set now(value: number) { now = value; },
    set expiresAtMs(value: number) { expiresAtMs = value; },
    set pricingDelayMs(value: number) { pricingDelayMs = value; },
    set rateDelayMs(value: number) { rateDelayMs = value; },
  };
}

describe('チャット権利確認後の遅延', () => {
  it.each([
    { delay: 30_001, expiry: 86_400_000, code: 'TEMPORARILY_UNAVAILABLE' },
    { delay: 1_000, expiry: 1_000, code: 'FEATURE_NOT_AVAILABLE' },
  ])('見積り中に権利が古くなるか期限切れなら原価を予約しない %#', async ({ delay, expiry, code }) => {
    const f = await setup();
    f.expiresAtMs = f.now + expiry;
    f.pricingDelayMs = delay;
    await expect(f.reserve()).rejects.toMatchObject({ code });
    expect(await f.memory.read(costGuardKey(`COST#DAY#${jstPeriod(f.now).day}`))).toBeUndefined();
  });

  it('検証から30秒ちょうどで権利が有効なら予約できる', async () => {
    const f = await setup();
    f.pricingDelayMs = 30_000;
    await expect(f.reserve()).resolves.toMatchObject({ phase: 'reserved' });
  });

  it('停止確認中に権利が期限切れなら生成を開始しない', async () => {
    const f = await setup();
    const reserved = await f.reserve();
    f.expiresAtMs = f.now + 1_000;
    vi.spyOn(f.switches, 'assertAllowed').mockImplementation(async () => { f.now += 1_000; });
    await expect(f.chat.startGeneration({
      device: f.device, reservationId: reserved.reservationId,
      expectedRevision: reserved.revision, operationId: 'start',
    })).rejects.toMatchObject({ code: 'FEATURE_NOT_AVAILABLE' });
    expect(await f.chat.getReservation(f.device, reserved.reservationId)).toMatchObject({ phase: 'reserved' });
  });

  it('生成時の枠読取中に権利が期限切れなら利用回数を消費しない', async () => {
    const f = await setup();
    const reserved = await f.reserve();
    f.expiresAtMs = f.now + 1_000;
    vi.spyOn(f.switches, 'assertAllowed').mockImplementation(async () => { f.rateDelayMs = 1_000; });
    await expect(f.chat.startGeneration({
      device: f.device, reservationId: reserved.reservationId,
      expectedRevision: reserved.revision, operationId: 'start',
    })).rejects.toMatchObject({ code: 'FEATURE_NOT_AVAILABLE' });
    expect(await f.chat.getReservation(f.device, reserved.reservationId)).toMatchObject({ phase: 'reserved' });
    expect(await f.memory.read(costGuardKey(`COST#DAY#${reserved.day}`)))
      .toMatchObject({ pools: { paidChat: { used: 0, held: 100 } } });
  });

  it('見積り後の枠読取中に検証が古くなれば原価を予約しない', async () => {
    const f = await setup();
    f.rateDelayMs = 30_001;
    await expect(f.reserve()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.memory.read(costGuardKey(`COST#DAY#${jstPeriod(f.now).day}`))).toBeUndefined();
  });

  it('枠読取中に日付が変われば前日の原価を予約しない', async () => {
    const f = await setup();
    f.now = Date.UTC(2026, 11, 15, 14, 59, 59);
    const day = jstPeriod(f.now).day;
    f.rateDelayMs = 2_000;
    await expect(f.reserve()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.memory.read(costGuardKey(`COST#DAY#${day}`))).toBeUndefined();
  });

  it('生成時の枠読取中にリースが切れたら開始せず原価を保持する', async () => {
    const f = await setup();
    const reserved = await f.reserve();
    f.rateDelayMs = 30_000;
    await expect(f.chat.startGeneration({
      device: f.device, reservationId: reserved.reservationId,
      expectedRevision: reserved.revision, operationId: 'start',
    })).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await f.chat.getReservation(f.device, reserved.reservationId)).toMatchObject({ phase: 'reserved' });
    expect(await f.memory.read(costGuardKey(`COST#DAY#${reserved.day}`)))
      .toMatchObject({ pools: { paidChat: { used: 0, held: 100 } } });
  });
});
