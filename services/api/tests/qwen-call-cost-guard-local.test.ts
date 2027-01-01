import { createGuardedQwenCall } from '../src/integrations/qwen-cost-guard.js';
import { QwenSettlementJob } from '../src/integrations/qwen-settlement-job.js';
import { createQwenSettlementRuntime } from '../src/integrations/qwen-settlement-runtime.js';
import { settlementPartition } from '../src/integrations/qwen-settlement-outbox.js';
import { generateKeyPairSync } from 'node:crypto';
import { CostGuardCalls } from '../src/integrations/cost-guard-calls.js';
import { GuardCallPermitIssuer, GuardCallPermitVerifier } from '../src/integrations/cost-guard-call-permit.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { CostGuardNotifications } from '../src/integrations/cost-guard-notifications.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QwenCallControl,
  type CallConfiguration,
  type CallConnectionEvidence,
  type CallControlDependencies,
  type CallReservation,
  type CallUpstreamStop,
  type ReservationOperation,
} from '../src/integrations/qwen-call-control.js';
import type { GuardCallReserve, GuardCallMutation, GuardCallReservation } from '../src/domain/cost-guard.js';

const initialTime = Date.UTC(2026, 11, 15, 12);
const device = { deviceId: 'test-device', platform: 'ios' as const };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function fixture(permitAgeMs = 0, simulateTimers = false, testDevice?: GuardCallReservation['device']) {
  const identity = testDevice ?? device;
  vi.useFakeTimers(simulateTimers ? {} : { toFake: ['Date'] });
  vi.setSystemTime(initialTime - permitAgeMs);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const issued = new GuardCallPermitIssuer('test-key', privateKey).issue(identity) as {
    callId: string; permit: string; expiresAtMs: number;
  };
  vi.setSystemTime(initialTime);
  const store = new MemoryCostGuardStore();
  const switches = new CostGuardSwitches(store);
  await switches.changeManual('call', 'on', 'off', null, 'test', 'release');
  const calls = new CostGuardCalls(store, {
    entitlement: { premium: async () => ({
      entitled: true, expiresAtMs: Date.now() + 86_400_000, verifiedAtMs: Date.now(),
    }) },
    pricing: async () => ({
      revision: 'test-price', microyenPerMinute: 60_000, setupMicroyen: 100,
      budget: { dayMicroyen: 1_000_000_000_000, monthMicroyen: 1_000_000_000_000 },
    }),
    switches,
    permitVerifier: new GuardCallPermitVerifier([{ keyId: 'test-key', publicKey }]),
    leaseMs: 30_000,
    stopMarginMs: 1_000,
  });
  const config: CallConfiguration = {
    callId: issued.callId,
    idempotencyKey: '11234567-89ab-4cde-8123-456789abcdef',
    learningLanguage: 'ja', conversationMode: 'daily', voiceType: 'female',
  };
  let lastReservation: GuardCallReservation | undefined;
  let lastReserveInput: GuardCallReserve | undefined;
  let lastMarkInput: GuardCallMutation | undefined;
  let lastConfirmInput: (GuardCallMutation & { connectedAtMs: number }) | undefined;
  let connection: CallConnectionEvidence | undefined;
  let connectHook = async () => {};
  let confirmHook = async () => {};
  let stopMode: 'disconnected' | 'unknown' = 'disconnected';
  let loseMutationResponse: 'reserve' | 'markConnecting' | undefined;
  let loseSettlementResponse = false;
  const toCall = (value: GuardCallReservation): CallReservation => ({
    reservationId: value.reservationId, revision: value.revision, fence: value.fence,
    permitUntilMs: value.authorizedUntilMs, leaseUntilMs: value.leaseUntilMs,
  });
  const mutation = (input: ReservationOperation): GuardCallMutation => ({
    device: identity, reservationId: input.reservation.reservationId, expectedRevision: input.reservation.revision,
    fence: input.reservation.fence, operationId: input.operationId,
  });
  const reserve = vi.fn<CallControlDependencies['reservations']['reserve']>(async ({ configuration, ownerId }) => {
    const input = {
      device: identity, callId: configuration.callId, operationId: configuration.idempotencyKey, ownerId,
      settingsFingerprint: 'test-settings', occupation: false, requestedMs: 60_000, permit: issued.permit,
    };
    lastReserveInput = input;
    const value = await calls.reserve(input) as GuardCallReservation;
    lastReservation = value;
    if (loseMutationResponse === 'reserve') throw new Error('simulated response loss');
    return { acquired: true, reservation: toCall(value) };
  });
  const markConnecting = vi.fn<CallControlDependencies['reservations']['markConnecting']>(async (input) => {
    lastMarkInput = mutation(input);
    const value = await calls.markConnecting(lastMarkInput) as GuardCallReservation;
    lastReservation = value;
    if (loseMutationResponse === 'markConnecting') throw new Error('simulated response loss');
    return toCall(value);
  });
  const confirmStarted = vi.fn<CallControlDependencies['reservations']['confirmStarted']>(async (input) => {
    lastConfirmInput = { ...mutation(input), connectedAtMs: input.connectedAtMs };
    await confirmHook();
    const value = await calls.confirmStarted(lastConfirmInput) as GuardCallReservation;
    lastReservation = value;
    return toCall(value);
  });
  const requestStop = vi.fn<CallControlDependencies['reservations']['requestStop']>(async (input) => {
    const value = await calls.requestStop(mutation(input)) as GuardCallReservation;
    lastReservation = value;
    return toCall(value);
  });
  const settle = vi.fn<CallControlDependencies['reservations']['settle']>(async (input) => {
    const value = await calls.settle({ ...mutation(input), proof: input.proof }) as GuardCallReservation;
    lastReservation = value;
    if (loseSettlementResponse) throw new Error('simulated response loss');
    return value.phase === 'settled' ? 'settled' : 'pending';
  });
  const connect = vi.fn(async (): Promise<CallConnectionEvidence> => {
    if (!lastReservation) throw new Error('reservation missing');
    await calls.assertConnectionStartAllowed({
      device: identity, reservationId: lastReservation.reservationId,
      expectedRevision: lastReservation.revision, fence: lastReservation.fence,
    });
    await connectHook();
    connection = { connectedAtMs: Date.now(), connectedAtMonotonicMs: performance.now() };
    return connection;
  });
  const stop = vi.fn(async (): Promise<CallUpstreamStop> => stopMode === 'unknown' || !connection
    ? { kind: 'unknown' }
    : { kind: 'disconnected', connection, disconnectedAtMs: Date.now(), disconnectedAtMonotonicMs: performance.now() });
  const deps: CallControlDependencies = {
    authenticate: async () => ({ ...identity, expiresAtMs: Date.now() + 86_400_000 }),
    entitlement: async () => ({ plan: 'premium', entitled: true, expiresAtMs: Date.now() + 86_400_000 }),
    callEnabled: async () => true,
    occupationEnabled: async () => true,
    validateScenario: async () => true,
    reservations: {
      reserve, markConnecting, confirmStarted, requestStop, settle,
      extend: async () => { throw new Error('not used'); },
    },
    upstream: {
      connect, stop, transcribe: async () => '入力',
      generate: async () => ({ audio: Buffer.from([1, 2]), transcript: '応答', matchesAudio: true }),
    },
    safety: { check: async () => 'allow' },
    onApprovedTurn: () => undefined,
    operationTimeoutMs: 1000,
  };
  return {
    store, config, deps, calls, issued, reserve, markConnecting, confirmStarted, requestStop, settle, connect, stop,
    get lastReservation() { return lastReservation; },
    get lastReserveInput() { return lastReserveInput; },
    get lastMarkInput() { return lastMarkInput; },
    get lastConfirmInput() { return lastConfirmInput; },
    set connectHook(value: () => Promise<void>) { connectHook = value; },
    set confirmHook(value: () => Promise<void>) { confirmHook = value; },
    set stopMode(value: 'disconnected' | 'unknown') { stopMode = value; },
    set loseMutationResponse(value: 'reserve' | 'markConnecting' | undefined) { loseMutationResponse = value; },
    set loseSettlementResponse(value: boolean) { loseSettlementResponse = value; },
    async current() {
      if (!lastReservation) throw new Error('reservation missing');
      return await calls.getReservation(identity, lastReservation.reservationId) as GuardCallReservation;
    },
    async heldCost(month: string) {
      return await store.read({ pk: `COST_GUARD#COST#MONTH#${month}`, sk: 'STATE' });
    },
  };
}

afterEach(() => vi.useRealTimers());

describe('Androidの切断から監視キューと内部HTTPS照合まで', () => {
  const android = { deviceId: '01234567-89ab-4cde-8123-456789abcdef', platform: 'android' as const };
  const settings = {
    usageUrl: 'https://ledger.invalid/usage', usageToken: 'mock-ledger',
    notifyUrl: 'https://notify.invalid/email', notifyToken: 'mock-mail', graceMs: 1000,
  };
  const retry = { batchItemFailures: [{ itemIdentifier: 'message' }] };
  async function pendingCall() {
    const f = await fixture(0, false, android);
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    await core.stop();
    const { reservationId, callId, fence, month } = await f.current();
    const body = JSON.stringify({ deviceId: android.deviceId, reservationId });
    const event = { Records: [{ messageId: 'message', body }] };
    const request = vi.fn<typeof fetch>();
    const run = createQwenSettlementRuntime({ ...settings, calls: f.calls, store: f.store }, request);
    return { run: () => run(event), f, request, identity: { reservationId, callId, fence }, month };
  }

  it('未確定の後に配送ID不一致を再試行し、同じ確定額は重複計上しない', async () => {
    const { run, request, identity, f, month } = await pendingCall();
    const deliveryId = `settlement:${identity.reservationId}:pending-cost:email`;
    vi.setSystemTime(initialTime + 1000);
    request.mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ delivered: true, deliveryId: '別の通知' }))
      .mockResolvedValueOnce(Response.json({ ...identity, final: true, actualMicroyen: 321 }))
      .mockResolvedValueOnce(Response.json({ delivered: true, deliveryId }));
    expect(await run()).toEqual(retry);
    expect(await f.current()).toMatchObject({ phase: 'pendingSettlement', slotsReleased: false });
    expect(await run()).toEqual(retry);
    expect(await f.current()).toMatchObject({ phase: 'settled', slotsReleased: true });
    vi.setSystemTime(initialTime + 61_000);
    expect(await run()).toEqual({ batchItemFailures: [] });
    expect(await run()).toEqual({ batchItemFailures: [] });
    expect(request).toHaveBeenCalledTimes(4);
    expect(await f.heldCost(month)).toMatchObject({ pools: { call: { held: 0, used: 321 } } });
    for (const [url, init] of request.mock.calls) {
      const usage = url === settings.usageUrl;
      if (!usage) expect(url).toBe(settings.notifyUrl);
      expect(init).toMatchObject({
        method: 'POST', redirect: 'error', signal: expect.any(AbortSignal),
        headers: { authorization: `Bearer ${usage ? settings.usageToken : settings.notifyToken}` },
      });
      const body = JSON.parse(String(init?.body));
      if (usage) expect(body).toEqual(identity);
      else expect(body).toMatchObject({ deliveryId, channel: 'email', notice: { code: 'callSettlementPending' } });
      expect(init?.body).not.toContain(android.deviceId);
    }
  });

  it('照会失敗、過大応答、確定根拠・内訳の不整合は保留し続ける', async () => {
    const { run, request, identity, f } = await pendingCall();
    const valid = { ...identity, final: true, actualMicroyen: 123 };
    const before = await f.current();
    for (const response of [
      Response.redirect('https://other.invalid/'), Response.json(valid, { status: 202 }),
      Response.json({ ...valid, padding: 'あ'.repeat(2000) }), new Response(JSON.stringify(valid)),
      Response.json({ ...valid, fence: identity.fence + 1 }), Response.json({ ...valid, final: false }),
      Response.json({ ...valid, actualMicroyen: 0.5 }), Response.json({ ...valid, actualCostByDay: null }),
      Response.json({ ...valid, actualCostByDay: { '2026-12-15': 124 } }),
    ]) {
      request.mockResolvedValueOnce(response);
      expect(await run()).toEqual(retry);
      expect(await f.current()).toEqual(before);
    }
  });

  it('非HTTPS、認証情報付きURL、送信先や認証の使い回しを初期化時に拒否する', async () => {
    const { calls, store } = await fixture();
    for (const overrides of [
      { usageUrl: 'http://ledger.invalid/' }, { notifyUrl: 'https://user@email.invalid/' },
      { usageUrl: 'https://ledger.invalid/?token' }, { notifyUrl: settings.usageUrl },
      { usageToken: settings.notifyToken }, { notifyToken: ' ' },
    ]) {
      expect(() => createQwenSettlementRuntime({ calls, store, ...settings, ...overrides })).toThrow();
    }
  });
});

// 署名許可の受け渡し・排他・証跡は試験用アダプターの仮定であり、実接続契約ではない。
describe('原価保護と非公開Qwen制御のローカル模擬接続', () => {
  it('期限切れ許可は予約せず上流にも接続しない', async () => {
    const f = await fixture(300_000);
    const core = new QwenCallControl(f.deps);
    await expect(core.start('token', f.config)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.connect).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    expect(f.lastReservation).toBeUndefined();
  });

  it.each(['same', 'different'] as const)(
    '同一開始の再送と別所有者の重複接続（操作ID: %s）で上流を二重起動しない', async (operationId) => {
      const f = await fixture();
      const entered = deferred<void>();
      const gate = deferred<void>();
      f.connectHook = async () => { entered.resolve(); await gate.promise; };
      const first = new QwenCallControl(f.deps);
      const second = new QwenCallControl(f.deps);
      const starting = first.start('token', f.config);
      await entered.promise;
      const replay = first.start('token', f.config);
      const secondConfig = operationId === 'same' ? f.config : {
        ...f.config, idempotencyKey: '21234567-89ab-4cde-8123-456789abcdef',
      };
      await expect(second.start('token', secondConfig)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      expect(await second.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
      expect(f.connect).toHaveBeenCalledOnce();
      gate.resolve();
      await Promise.all([starting, replay]);
      expect(f.confirmStarted).toHaveBeenCalledOnce();
      f.stopMode = 'unknown';
      expect(await first.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
      expect(f.settle).not.toHaveBeenCalled();
      expect(await f.current()).toMatchObject({ phase: 'stopping', slotsReleased: false });
    },
  );

  it('接続前確認後の遅延が期限を越えれば開始確定に失敗し枠を保留する', async () => {
    const f = await fixture(294_000);
    f.connectHook = async () => { vi.setSystemTime(f.issued.expiresAtMs); };
    const core = new QwenCallControl(f.deps);
    await expect(core.start('token', f.config)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(f.connect).toHaveBeenCalledOnce();
    expect(f.confirmStarted).toHaveBeenCalledOnce();
    expect(f.confirmStarted.mock.calls[0]?.[0].connectedAtMs).toBe(f.issued.expiresAtMs);
    expect(f.stop).toHaveBeenCalledOnce();
    expect(f.settle).not.toHaveBeenCalled();
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    expect(await f.current()).toMatchObject({ phase: 'connecting', slotsReleased: false });
  });

  it('接続前確認後の停止競合は上流接続の原子保証ではなく、結果を保留する', async () => {
    const f = await fixture();
    f.connectHook = async () => {
      const current = await f.current();
      await f.calls.requestStop({
        device, reservationId: current.reservationId, expectedRevision: current.revision,
        fence: current.fence, operationId: 'concurrent-stop',
      });
    };
    const core = new QwenCallControl(f.deps);
    await expect(core.start('token', f.config)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(f.connect).toHaveBeenCalledOnce();
    expect(f.confirmStarted).toHaveBeenCalledOnce();
    expect(f.stop).toHaveBeenCalledOnce();
    expect(f.settle).not.toHaveBeenCalled();
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    expect(await f.current()).toMatchObject({ phase: 'stopping', slotsReleased: false });
  });

  it('期限前の模擬接続に対する期限後の初回確定と再送は異なる', async () => {
    const f = await fixture(294_000);
    f.confirmHook = async () => { vi.setSystemTime(f.issued.expiresAtMs); };
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    expect(f.lastConfirmInput?.connectedAtMs).toBeLessThan(f.issued.expiresAtMs);
    expect(await f.current()).toMatchObject({ phase: 'active', slotsReleased: false });
    await expect(f.calls.confirmStarted(f.lastConfirmInput!))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    f.stopMode = 'unknown';
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    expect(await f.current()).toMatchObject({ phase: 'stopping', slotsReleased: false });
  });

  it('接続中遷移の再送は期限前のみ成立し期限後は枠を保留する', async () => {
    const f = await fixture(294_000);
    const entered = deferred<void>();
    const gate = deferred<void>();
    f.connectHook = async () => { entered.resolve(); await gate.promise; };
    const core = new QwenCallControl(f.deps);
    const starting = core.start('token', f.config).catch((error: unknown) => error);
    await entered.promise;
    expect(f.lastMarkInput!).toBeDefined();
    await expect(f.calls.markConnecting(f.lastMarkInput!)).resolves.toMatchObject({ phase: 'connecting' });
    await expect(f.calls.reserve(f.lastReserveInput!)).resolves.toMatchObject({ phase: 'reserved' });
    vi.setSystemTime(f.issued.expiresAtMs);
    await expect(f.calls.markConnecting(f.lastMarkInput!)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await expect(f.calls.reserve(f.lastReserveInput!)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    gate.resolve();
    expect(await starting).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    expect(await f.current()).toMatchObject({ phase: 'connecting', slotsReleased: false });
  });

  it.each(['reserve', 'markConnecting'] as const)(
    '%s の確定後に応答を失うと上流接続せず、期限後の再送も拒否して保留する',
    async (operation) => {
      const f = await fixture();
      f.loseMutationResponse = operation;
      const core = new QwenCallControl(f.deps);
      await expect(core.start('token', f.config)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      expect(f.connect).not.toHaveBeenCalled();
      expect(f.settle).not.toHaveBeenCalled();
      expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
      expect(await f.current()).toMatchObject({
        phase: operation === 'reserve' ? 'reserved' : 'connecting', slotsReleased: false,
      });
      vi.setSystemTime(f.issued.expiresAtMs);
      if (operation === 'reserve') {
        await expect(f.calls.reserve(f.lastReserveInput!)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      } else {
        await expect(f.calls.markConnecting(f.lastMarkInput!)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      }
      expect(await f.current()).toMatchObject({ slotsReleased: false });
    },
  );

  it('停止証拠が不明なら精算せず枠を保持する', async () => {
    const f = await fixture();
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    f.stopMode = 'unknown';
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    expect(f.settle).not.toHaveBeenCalled();
    expect(await f.current()).toMatchObject({ phase: 'stopping', slotsReleased: false });
  });

  it('精算応答喪失は不明とし、原価未確定の状態を完了と扱わない', async () => {
    const f = await fixture();
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    f.loseSettlementResponse = true;
    expect(await core.stop()).toMatchObject({ stopConfirmed: true, settlement: 'unknown' });
    expect(f.settle).toHaveBeenCalledOnce();
    const current = await f.current();
    expect(current).toMatchObject({
      phase: 'pendingSettlement', actualMicroyen: null, slotsReleased: false,
    });
    expect(await f.heldCost(current.month)).toMatchObject({
      pools: { call: { held: current.reservedMicroyen, used: 0 } },
    });
  });
});

describe('原価予約付きの通話組み立て', () => {
  it('通話中にリースを更新し、停止判定の読取障害で上流を切断して重複停止を一度だけ処理する', async () => {
    const android = { deviceId: '01234567-89ab-4cde-8123-456789abcdef', platform: 'android' as const };
    const f = await fixture(0, true, android);
    const connection = { connectedAtMs: Date.now(), connectedAtMonotonicMs: performance.now() };
    const stop = vi.fn(async (): Promise<CallUpstreamStop> => ({
      kind: 'disconnected', connection, disconnectedAtMs: Date.now(),
      disconnectedAtMonotonicMs: performance.now(),
    }));
    const extend = vi.spyOn(f.calls, 'extend');
    const settle = vi.spyOn(f.calls, 'settle');
    const call = createGuardedQwenCall({
      ...f.deps,
      upstream: { ...f.deps.upstream, connect: async () => connection, stop },
    }, f.calls, f.issued.permit, 60_000);
    await call.start('token', f.config);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(extend).toHaveBeenCalledOnce();
    await expect(extend.mock.results[0]!.value).resolves.toMatchObject({ phase: 'active' });
    expect(stop).not.toHaveBeenCalled();
    vi.spyOn(f.calls.switches, 'assertAllowed').mockRejectedValue(new Error('読取不能'));
    await vi.advanceTimersByTimeAsync(3_000);
    const first = call.stop();
    expect(call.stop()).toBe(first);
    expect(await first).toMatchObject({ reason: 'guard', stopConfirmed: true, settlement: 'pending' });
    expect(extend).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledOnce();
    const pending = await settle.mock.results[0]!.value;
    expect(await f.store.read({ pk: settlementPartition, sk: pending.reservationId }))
      .toEqual({ deviceId: android.deviceId, enqueuedAtMs: Date.now(), revision: expect.any(String) });
  });

  it('未達通知を精算後も同じ配送IDで再送し、以後は照会・再課金しない', async () => {
    const f = await fixture();
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    await core.stop();
    const { reservationId, callId, fence, month } = await f.current();
    const send = vi.fn<(channel: string, notice: unknown, id: string) => Promise<void>>(async () => {})
      .mockRejectedValueOnce(new Error());
    const report = { reservationId, callId, fence, final: true as const, actualMicroyen: 321 };
    const read = vi.fn(async (): Promise<typeof report | null> => report).mockResolvedValueOnce(null);
    const job = new QwenSettlementJob(f.calls, new CostGuardNotifications(f.store, { send }), 60_000, read);
    vi.setSystemTime(initialTime + 60_000);
    await expect(job.run(device, reservationId)).rejects.toThrow();
    expect(await f.current()).toMatchObject({ phase: 'pendingSettlement', slotsReleased: false });
    vi.setSystemTime(initialTime + 120_000);
    expect(await job.run(device, reservationId)).toBe('settled');
    expect(await job.run(device, reservationId)).toBe('settled');
    expect(read).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]![2]).toEqual(send.mock.calls[1]![2]);
    expect(await f.heldCost(month)).toMatchObject({ pools: { call: { held: 0, used: 321 } } });
  });

  it('確定原価の照会失敗・対象違い・不正金額では予約を保持し、通知は一度だけ送る', async () => {
    const f = await fixture();
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    await core.stop();
    const pending = await f.current();
    const { reservationId, callId, fence } = pending;
    const send = vi.fn(async () => {});
    const report = { reservationId, callId, fence, final: true as const, actualMicroyen: 12 };
    const read = vi.fn(async () => report).mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce({ ...report, callId: 'different' })
      .mockResolvedValueOnce({ ...report, actualMicroyen: -1 });
    const job = new QwenSettlementJob(f.calls, new CostGuardNotifications(f.store, { send }), 1, read);
    vi.setSystemTime(initialTime + 1);
    for (let i = 0; i < 3; ++i) await expect(job.run(device, reservationId)).rejects.toThrow();
    expect(await f.current()).toEqual(pending);
    expect(send).toHaveBeenCalledOnce();
  });

  it('上流の照会が応答しない場合も期限で中止し、未精算のまま通知する', async () => {
    const f = await fixture(0, true);
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    await core.stop();
    const pending = await f.current();
    const send = vi.fn(async () => {});
    const abort = vi.fn();
    const job = new QwenSettlementJob(f.calls, new CostGuardNotifications(f.store, { send }), 1,
      (_identity, signal) => new Promise(() => signal.addEventListener('abort', abort)));
    const result = expect(job.run(device, pending.reservationId)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(abort).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(await f.current()).toEqual(pending);
  });

  it('猶予到達時に未精算をメールだけで一度通知し、回収後は通知しない', async () => {
    const f = await fixture();
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    await core.stop();
    const pending = await f.current();
    const check = () => f.calls.notifyPendingSettlement(device, pending.reservationId, 60_000);
    vi.setSystemTime(initialTime + 59_999);
    expect(await check()).toBeNull();
    vi.setSystemTime(initialTime + 60_000);
    const send = vi.fn(async () => {});
    const notifications = new CostGuardNotifications(f.store, { send });
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = await check();
      expect(id).toBeTruthy();
      await notifications.deliver(id!);
    }
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith('email', expect.objectContaining({
      code: 'callSettlementPending', severity: 'critical', values: { callMs: pending.billedMs },
    }), expect.any(String), expect.any(AbortSignal));
    await f.calls.reconcilePending({
      device, reservationId: pending.reservationId, callId: pending.callId, fence: pending.fence,
      operationId: 'usage-event', expectedRevision: pending.revision, actualMicroyen: 321,
    });
    expect(await check()).toBeNull();
  });

  it('精算応答を失っても保存済みの切断証跡と確定原価から一度だけ回収する', async () => {
    const f = await fixture();
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    f.loseSettlementResponse = true;
    expect(await core.stop()).toMatchObject({ settlement: 'unknown' });
    const pending = await f.current();
    const input = {
      device, reservationId: pending.reservationId, callId: pending.callId, fence: pending.fence,
      operationId: 'usage-event-1', expectedRevision: pending.revision, actualMicroyen: 321,
    };
    await expect(f.calls.reconcilePending({ ...input, callId: 'another-call' })).rejects.toThrow();
    await expect(f.calls.reconcilePending({ ...input, fence: pending.fence + 1 })).rejects.toThrow();
    await expect(f.calls.reconcilePending({ ...input, actualMicroyen: -1 })).rejects.toThrow();
    expect(await f.current()).toEqual(pending);
    const settled = await f.calls.reconcilePending(input);
    expect(settled).toMatchObject({
      phase: 'settled', slotsReleased: true, actualMicroyen: 321, billedMs: pending.billedMs,
    });
    expect(await f.calls.reconcilePending(input)).toEqual(settled);
    await expect(f.calls.reconcilePending({ ...input, actualMicroyen: 99 })).rejects.toThrow();
    await expect(f.calls.reconcilePending({
      ...input, operationId: 'usage-event-2', expectedRevision: settled.revision,
    })).rejects.toThrow();
    expect(await f.heldCost(pending.month)).toMatchObject({ pools: { call: { held: 0, used: 321 } } });
  });

  it('切断証跡を確認できない場合は実績金額だけで枠を解放しない', async () => {
    const f = await fixture();
    const core = new QwenCallControl(f.deps);
    await core.start('token', f.config);
    f.stopMode = 'unknown';
    await core.stop();
    const current = await f.current();
    await expect(f.calls.reconcilePending({
      device, reservationId: current.reservationId, callId: current.callId, fence: current.fence,
      operationId: 'usage-event-1', expectedRevision: current.revision, actualMicroyen: 0,
    })).rejects.toThrow();
    expect(await f.current()).toMatchObject({ phase: 'stopping', slotsReleased: false });
  });

  it('署名・接続直前判定を経て一度だけ接続し、原価未確定の精算を保留する', async () => {
    const f = await fixture();
    let connection: CallConnectionEvidence | undefined;
    const connect = vi.fn(async () => {
      connection = { connectedAtMs: Date.now(), connectedAtMonotonicMs: performance.now() };
      return connection;
    });
    const stop = async (): Promise<CallUpstreamStop> => connection
      ? { kind: 'disconnected', connection, disconnectedAtMs: Date.now(), disconnectedAtMonotonicMs: performance.now() }
      : { kind: 'unknown' };
    const deps = { ...f.deps, upstream: { ...f.deps.upstream, connect, stop } };
    const checked = vi.spyOn(f.calls, 'assertConnectionStartAllowed');
    const call = createGuardedQwenCall(deps, f.calls, f.issued.permit, 60_000);
    await call.start('token', f.config);
    await call.commitTurn('71234567-89ab-4cde-8123-456789abcdef', Buffer.from([1, 2]));
    expect(checked).toHaveBeenCalledOnce();
    expect(checked.mock.invocationCallOrder[0]).toBeLessThan(connect.mock.invocationCallOrder[0]!);
    expect(await call.stop()).toMatchObject({ stopConfirmed: true, settlement: 'pending' });
    const duplicate = createGuardedQwenCall(deps, f.calls, f.issued.permit, 60_000);
    await expect(duplicate.start('token', f.config)).rejects.toThrow();
    expect(connect).toHaveBeenCalledOnce();
  });

  it('開始許可が無効なら上流接続しない', async () => {
    const f = await fixture();
    const call = createGuardedQwenCall(f.deps, f.calls, 'invalid', 60_000);
    await expect(call.start('token', f.config)).rejects.toThrow();
    expect(f.connect).not.toHaveBeenCalled();
  });
});
