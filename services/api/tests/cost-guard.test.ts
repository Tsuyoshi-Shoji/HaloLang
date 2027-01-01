import { createHash, generateKeyPairSync } from 'node:crypto';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  CALL_MAX_MS, CALL_MONTHLY_MS, type GuardCallMutation, type GuardCallReservation, jstPeriod,
} from '../src/domain/cost-guard.js';
import { CostGuardCalls } from '../src/integrations/cost-guard-calls.js';
import { GuardCallPermitIssuer, GuardCallPermitVerifier } from '../src/integrations/cost-guard-call-permit.js';
import {
  changeCounter, costGuardKey, type GuardCostLedger, type GuardCounter, monthlyGuardBudget,
} from '../src/integrations/cost-guard-ledger.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { callRetentionGateKey } from '../src/integrations/cost-guard-call-retention.js';
import { CostGuardNotifications } from '../src/integrations/cost-guard-notifications.js';
import { QwenSettlementJob } from '../src/integrations/qwen-settlement-job.js';
import { DynamoCostGuardStore, MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

async function fixture(initial = Date.UTC(2026, 11, 15, 12)) {
  let now = initial;
  const store = new MemoryCostGuardStore();
  const switches = new CostGuardSwitches(store, () => now);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const permitIssuer = new GuardCallPermitIssuer('test-key', privateKey, () => now);
  const permitVerifier = new GuardCallPermitVerifier([{ keyId: 'test-key', publicKey }], () => now);
  for (const feature of ['call', 'occupation', 'chatFree', 'chatPaid'] as const) {
    await switches.changeManual(feature, 'on', 'off', null, 'admin', 'recovery');
  }
  const premium = vi.fn(async () => ({
    entitled: true, expiresAtMs: now + 86_400_000, verifiedAtMs: now,
  }));
  const pricing = vi.fn(async () => ({
    revision: 'price-1', microyenPerMinute: 60_000, setupMicroyen: 100,
    budget: { dayMicroyen: 1_000_000_000_000, monthMicroyen: 1_000_000_000_000 },
  }));
  const calls = new CostGuardCalls(store, {
    clock: () => now, entitlement: { premium }, pricing, switches, permitVerifier,
    leaseMs: 30_000, stopMarginMs: 1000,
  });
  let sequence = 0;
  const reserveInput = (deviceId = 'device', requestedMs = 60_000) => {
    const device = { deviceId, platform: 'ios' as const };
    const issued = permitIssuer.issue(device);
    return {
      device, callId: issued.callId, permit: issued.permit, operationId: `reserve-${sequence++}`,
      ownerId: 'relay', settingsFingerprint: 'settings', occupation: false, requestedMs,
    };
  };
  const reserve = (deviceId = 'device', requestedMs = 60_000) => calls.reserve(reserveInput(deviceId, requestedMs));
  const mutation = (record: GuardCallReservation): GuardCallMutation => ({
    device: record.device, reservationId: record.reservationId, operationId: `operation-${sequence++}`,
    expectedRevision: record.revision, fence: record.fence,
  });
  const start = async (record: GuardCallReservation) => {
    const connecting = await calls.markConnecting(mutation(record));
    return calls.confirmStarted({ ...mutation(connecting), connectedAtMs: now });
  };
  return {
    store, switches, calls, premium, pricing, reserve, reserveInput, mutation, start,
    get now() { return now; },
    set now(value: number) { now = value; },
  };
}

describe('機能スイッチの停止・競合・監査', () => {
  it('初期状態の販売停止検知後は初回公開操作でも復旧できない', async () => {
    const store = new MemoryCostGuardStore();
    const switches = new CostGuardSwitches(store);
    const stopped = await switches.stop('sales', 'incident', 'purchaseFailure');
    expect(stopped.state).toBe('off');
    expect(stopped.revision).not.toBeNull();
    await expect(switches.changeManual('sales', 'on', 'off', stopped.revision, 'admin', 'release'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await expect(switches.changeManual('sales', 'on', 'off', stopped.revision, 'admin', 'recovery'))
      .resolves.toMatchObject({ state: 'on' });
  });

  it('sales の停止は revision と同じ監査を保存し、停止済み no-op も検知を残す', async () => {
    const f = await fixture();
    await f.switches.changeManual('sales', 'on', 'off', null, 'admin', 'recovery');
    const stopped = await f.switches.stop('sales', 'failure-1', 'purchaseFailure');
    expect(stopped.state).toBe('off');
    expect(await f.store.read({
      pk: 'AUDIT#sales', sk: `${new Date(f.now).toISOString()}#${stopped.revision}`,
    })).toMatchObject({ state: 'off', changedBy: 'auto', reason: 'incident', revision: stopped.revision });
    const repeated = await f.switches.stop('sales', 'failure-1', 'purchaseFailure');
    expect(repeated).toEqual(stopped);
    expect((await f.switches.stop('sales', 'failure-2', 'purchaseFailure')).revision).toBe(stopped.revision);
    await expect(f.switches.changeManual('sales', 'on', 'on', null, 'admin', 'recovery'))
      .rejects.toMatchObject({ code: 'STATE_CHANGED' });
  });

  it('sales が on でも信頼時刻・活動基準・受付の原子性が未保証なら販売を拒否する', async () => {
    const f = await fixture();
    await f.switches.changeManual('sales', 'on', 'off', null, 'admin', 'release');
    await expect(f.switches.assertAllowed('sales')).rejects.toMatchObject({
      code: 'TEMPORARILY_UNAVAILABLE', statusCode: 503,
    });
  });

  it('日付が変わっても日次停止を解除せず、責任者の手動復旧が必要', async () => {
    const f = await fixture();
    await f.switches.stop('chatFree', 'daily', 'freeDailyCost');
    f.now = jstPeriod(f.now).dayEndMs;
    const current = await f.switches.resumeExpiredFreeDaily();
    expect(current.state).toBe('off');
    expect(current.causes.map((cause) => cause.code)).toEqual(['freeDailyCost']);
    await expect(f.switches.changeManual('chatFree', 'on', 'off', current.revision, 'admin', 'release'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await expect(f.switches.changeManual('chatFree', 'newDevicesOnly', 'off', current.revision, 'admin', 'release'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await expect(f.switches.changeManual('chatFree', 'on', 'off', current.revision, 'auto', 'recovery'))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await f.switches.changeManual('chatFree', 'on', 'off', current.revision, 'admin', 'recovery');
    await expect(f.switches.assertAllowed('chatFree')).resolves.toBeUndefined();
  });

  it('日次解除と重大停止の同時実行でも重大停止を維持する', async () => {
    const f = await fixture();
    await f.switches.stop('chatFree', 'daily', 'freeDailyCost');
    f.now = jstPeriod(f.now).dayEndMs;
    await Promise.all([
      f.switches.resumeExpiredFreeDaily(),
      f.switches.stop('chatFree', 'incident', 'aiFailure'),
    ]);
    expect(await f.switches.read('chatFree')).toMatchObject({
      state: 'off', causes: [
        expect.objectContaining({ code: 'freeDailyCost' }), expect.objectContaining({ code: 'aiFailure' }),
      ],
    });
  });

  it('newDevicesOnly は JST 当日の初回発行端末だけ停止し、不明なら許可しない', async () => {
    const f = await fixture();
    await f.switches.stop('chatFree', 'burst', 'tokenIssuance', 'newDevicesOnly');
    await expect(f.switches.assertAllowed('chatFree', f.now)).rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
    await expect(f.switches.assertAllowed('chatFree', jstPeriod(f.now).dayEndMs - 86_400_001))
      .resolves.toBeUndefined();
    await expect(f.switches.assertAllowed('chatFree')).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await expect(f.switches.assertAllowed('sales')).rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
  });
});

describe('通話の予約・精算・期限回収', () => {
  it('署名付き開始許可を予約より先に検証し、期限切れ再送や不正許可で枠を消費しない', async () => {
    const f = await fixture();
    const input = f.reserveInput();
    const reserved = await f.calls.reserve(input);
    await expect(f.calls.reserve(input)).resolves.toEqual(reserved);
    f.now += 300_000;
    await expect(f.calls.reserve(input)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await expect(f.calls.reserve({ ...f.reserveInput(), permit: 'invalid' }))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${reserved.month}`)))
      .toMatchObject({ pools: { call: { held: reserved.reservedMicroyen, used: 0 } } });
  });

  it('同一操作の再送では予約を復元しても接続権を再取得しない', async () => {
    const f = await fixture();
    const input = f.reserveInput();
    const result = await f.calls.acquire(input);
    expect(result.acquired).toBe(true);
    expect(await f.calls.acquire(input)).toEqual({ ...result, acquired: false });
  });

  it('開始許可なしでは予約も原価確保も行わない', async () => {
    const f = await fixture();
    const input = f.reserveInput();
    await expect(f.calls.reserve({ ...input, permit: undefined as unknown as string }))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toBeUndefined();
    expect(await f.store.read(costGuardKey(`COST#MONTH#${jstPeriod(f.now).month}`))).toBeUndefined();
  });

  it('83日停止・削除ゲート中は新規予約・接続準備・接続直前判定を拒否する', async () => {
    const reserveFixture = await fixture();
    await reserveFixture.store.transact(async (tx) => {
      await tx.get(callRetentionGateKey);
      tx.put(callRetentionGateKey, { blocked: true, deletionPending: 0, stopUnconfirmed: 1 });
    });
    await expect(reserveFixture.reserve()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await reserveFixture.store.read(costGuardKey('CALL_CAPACITY'))).toBeUndefined();
    expect(reserveFixture.premium).not.toHaveBeenCalled();
    expect(reserveFixture.pricing).not.toHaveBeenCalled();

    const connectingFixture = await fixture();
    const reserved = await connectingFixture.reserve();
    await connectingFixture.store.transact(async (tx) => {
      await tx.get(callRetentionGateKey);
      tx.put(callRetentionGateKey, { blocked: true, deletionPending: 1, stopUnconfirmed: 1 });
    });
    await expect(connectingFixture.calls.markConnecting(connectingFixture.mutation(reserved)))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await connectingFixture.calls.getReservation(reserved.device, reserved.reservationId))
      .toMatchObject({ phase: 'reserved', slotsReleased: false });

    const beforeStartFixture = await fixture();
    const beforeStartReservation = await beforeStartFixture.reserve();
    const connecting = await beforeStartFixture.calls.markConnecting(
      beforeStartFixture.mutation(beforeStartReservation),
    );
    await beforeStartFixture.store.transact(async (tx) => {
      await tx.get(callRetentionGateKey);
      tx.put(callRetentionGateKey, { blocked: true, deletionPending: 1, stopUnconfirmed: 1 });
    });
    await expect(beforeStartFixture.calls.assertConnectionStartAllowed({
      device: connecting.device, reservationId: connecting.reservationId,
      expectedRevision: connecting.revision, fence: connecting.fence,
    })).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
  });

  it('予約確定中に許可が失効した場合は成功応答せず、枠を安全側に保留する', async () => {
    const f = await fixture();
    const input = f.reserveInput();
    const expiresAtMs = f.now + 300_000;
    const transact = f.store.transact.bind(f.store);
    vi.spyOn(f.store, 'transact').mockImplementationOnce(async (action) => {
      const result = await transact(action);
      f.now = expiresAtMs;
      return result;
    });
    await expect(f.calls.reserve(input)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${jstPeriod(f.now).month}`)))
      .toMatchObject({ pools: { call: { held: expect.any(Number), used: 0 } } });
  });

  it('5分許可は予約後の開始・接続確定にも適用し、期限境界で枠を保持する', async () => {
    const f = await fixture();
    const permitInput = f.reserveInput();
    const expiresAtMs = f.now + 300_000;
    f.now = expiresAtMs - 1000;
    const reserved = await f.calls.reserve(permitInput);
    f.now = expiresAtMs;
    await expect(f.calls.markConnecting(f.mutation(reserved)))
    .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.calls.getReservation(reserved.device, reserved.reservationId))
    .toMatchObject({ phase: 'reserved', slotsReleased: false });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });

    const g = await fixture();
    const nextPermitInput = g.reserveInput();
    const nextExpiresAtMs = g.now + 300_000;
    g.now = nextExpiresAtMs - 1000;
    const nextReserved = await g.calls.reserve(nextPermitInput);
    const connecting = await g.calls.markConnecting(g.mutation(nextReserved));
    await expect(g.calls.assertConnectionStartAllowed({
      device: connecting.device, reservationId: connecting.reservationId,
      expectedRevision: connecting.revision, fence: connecting.fence,
    })).resolves.toBeUndefined();
    g.now = nextExpiresAtMs;
    await expect(g.calls.assertConnectionStartAllowed({
      device: connecting.device, reservationId: connecting.reservationId,
      expectedRevision: connecting.revision, fence: connecting.fence,
    })).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await expect(g.calls.confirmStarted({
      ...g.mutation(connecting), connectedAtMs: nextExpiresAtMs,
    })).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await g.calls.getReservation(connecting.device, connecting.reservationId))
      .toMatchObject({ phase: 'connecting', slotsReleased: false });
  });

  it('接続遷移の応答喪失後は期限後の同一再送を拒否し、停止証明が揃うまで枠を保留する', async () => {
    const f = await fixture();
    const permitInput = f.reserveInput();
    const expiresAtMs = f.now + 300_000;
    f.now = expiresAtMs - 1000;
    const reserved = await f.calls.reserve(permitInput);
    const markInput = f.mutation(reserved);
    const transact = f.store.transact.bind(f.store);
    vi.spyOn(f.store, 'transact').mockImplementationOnce(async (action) => {
      await transact(action);
      throw new Error('simulated response loss');
    });
    await expect(f.calls.markConnecting(markInput))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.calls.getReservation(reserved.device, reserved.reservationId))
      .toMatchObject({ phase: 'connecting', slotsReleased: false });

    f.now = expiresAtMs;
    await expect(f.calls.markConnecting(markInput))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    const uncertain = await f.calls.getReservation(reserved.device, reserved.reservationId);
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${uncertain.month}`)))
      .toMatchObject({ pools: { call: { held: expect.any(Number), used: 0 } } });

    const stopping = await f.calls.requestStop(f.mutation(uncertain));
    const settled = await f.calls.settle({
      ...f.mutation(stopping),
      proof: { kind: 'neverConnected', checkedAtMs: f.now },
      actualMicroyen: 0,
    });
    expect(settled).toMatchObject({ phase: 'settled', slotsReleased: true, billedMs: 0 });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 0 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${uncertain.month}`)))
      .toMatchObject({ pools: { call: { held: 0, used: 0 } } });
  });

  it('接続遷移の確定応答が期限後に戻った場合は成功を返さず予約を保留する', async () => {
    const f = await fixture();
    const permitInput = f.reserveInput();
    const expiresAtMs = f.now + 300_000;
    f.now = expiresAtMs - 1000;
    const reserved = await f.calls.reserve(permitInput);
    const markInput = f.mutation(reserved);
    const transact = f.store.transact.bind(f.store);
    vi.spyOn(f.store, 'transact').mockImplementationOnce(async (action) => {
      const result = await transact(action);
      f.now = expiresAtMs;
      return result;
    });
    await expect(f.calls.markConnecting(markInput))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.calls.getReservation(reserved.device, reserved.reservationId))
      .toMatchObject({ phase: 'connecting', slotsReleased: false });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
  });

  it('期限後のconfirmStartedは期限前の接続時刻だけを確定し、新規開始は許可しない', async () => {
    const f = await fixture();
    const permitInput = f.reserveInput();
    const expiresAtMs = f.now + 300_000;
    f.now = expiresAtMs - 1000;
    const reserved = await f.calls.reserve(permitInput);
    const connecting = await f.calls.markConnecting(f.mutation(reserved));

    f.now = expiresAtMs + 1;
    const started = await f.calls.confirmStarted({
      ...f.mutation(connecting), connectedAtMs: expiresAtMs - 1,
    });
    expect(started).toMatchObject({ phase: 'active', startedAtMs: expiresAtMs - 1 });
  });

  it('confirmStarted応答喪失後は失効した許可の再送を拒否し、停止証明による回復まで枠を保持する', async () => {
    const f = await fixture();
    const permitInput = f.reserveInput();
    const expiresAtMs = f.now + 300_000;
    f.now = expiresAtMs - 1000;
    const reserved = await f.calls.reserve(permitInput);
    const connecting = await f.calls.markConnecting(f.mutation(reserved));
    const connectedAtMs = expiresAtMs - 1;
    f.now = connectedAtMs;
    const confirmInput = { ...f.mutation(connecting), connectedAtMs };
    const transact = f.store.transact.bind(f.store);
    vi.spyOn(f.store, 'transact').mockImplementationOnce(async (action) => {
      await transact(action);
      f.now = expiresAtMs + 1;
      throw new Error('simulated response loss');
    });
    await expect(f.calls.confirmStarted(confirmInput))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.calls.getReservation(connecting.device, connecting.reservationId))
      .toMatchObject({ phase: 'active', startedAtMs: connectedAtMs, slotsReleased: false });

    await expect(f.calls.confirmStarted(confirmInput))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    const uncertain = await f.calls.getReservation(connecting.device, connecting.reservationId);
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${uncertain.month}`)))
      .toMatchObject({ pools: { call: { held: expect.any(Number), used: 0 } } });

    const stopping = await f.calls.requestStop(f.mutation(uncertain));
    const settled = await f.calls.settle({
      ...f.mutation(stopping),
      proof: {
        kind: 'disconnected', connectedAtMs, disconnectedAtMs: f.now, measuredElapsedMs: 2,
      },
      actualMicroyen: 0,
    });
    expect(settled).toMatchObject({ phase: 'settled', slotsReleased: true, billedMs: 2 });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 0 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${uncertain.month}`)))
      .toMatchObject({ pools: { call: { held: 0, used: 0 } } });
  });

  it('30分を超える要求でも1回の予約は30分までに制限する', async () => {
    const f = await fixture();
    const record = await f.reserve('device', CALL_MAX_MS + 60_000);
    expect(record.reservedMs).toBe(CALL_MAX_MS);
    expect(record.hardStopAtMs).toBe(f.now + CALL_MAX_MS);
    expect(record.authorizedUntilMs).toBeLessThan(record.hardStopAtMs);
  });

  it('応答喪失後の同一操作を古い revision でも再送でき、別入力は拒否する', async () => {
    const f = await fixture();
    const record = await f.reserve();
    const input = f.mutation(record);
    const connecting = await f.calls.markConnecting(input);
    expect(await f.calls.markConnecting(input)).toEqual(connecting);
    await expect(f.calls.markConnecting({ ...input, expectedRevision: 'other' }))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    await expect(f.calls.getReservation({ deviceId: 'other', platform: 'ios' }, record.reservationId))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('同端末の同時予約は1件だけ成功し、全体20件を越えて開始しない', async () => {
    const f = await fixture();
    const simultaneous = await Promise.allSettled([f.reserve(), f.reserve()]);
    expect(simultaneous.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(simultaneous.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { code: 'CALL_IN_PROGRESS' },
    });
    for (let index = 1; index < 20; index++) await f.reserve(`device-${index}`);
    await expect(f.reserve('overflow')).rejects.toMatchObject({ code: 'CALL_CAPACITY', retryAfterSeconds: 60 });
  });

  it('切断証跡なしのリース失効・回収は同時枠と時間・原価予約を解放しない', async () => {
    const f = await fixture();
    const active = await f.start(await f.reserve());
    f.now = active.leaseUntilMs;
    const recovered = await f.calls.reclaim({ ...f.mutation(active), newOwnerId: 'worker' });
    expect(recovered).toMatchObject({ phase: 'stopping', fence: 2, slotsReleased: false });
    await expect(f.reserve()).rejects.toMatchObject({ code: 'CALL_IN_PROGRESS' });
    await expect(f.calls.extend({ ...f.mutation(active), additionalMs: 1000 }))
      .rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${active.month}`)))
      .toMatchObject({ pools: { call: { held: active.reservedMicroyen, used: 0 } } });
  });

  it('切断と回収の競合、精算の再送で二重計上・二重解放しない', async () => {
    const f = await fixture();
    const active = await f.start(await f.reserve());
    f.now += 30_000;
    const input = {
      ...f.mutation(active),
      proof: {
        kind: 'disconnected' as const, connectedAtMs: active.startedAtMs!, disconnectedAtMs: f.now,
        measuredElapsedMs: 30_000,
      },
      actualMicroyen: active.reservedMicroyen + 100,
    };
    const raced = await Promise.allSettled([
      f.calls.settle(input),
      f.calls.reclaim({ ...f.mutation(active), newOwnerId: 'worker' }),
    ]);
    expect(raced.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    let current = await f.calls.getReservation(active.device, active.reservationId);
    if (!current.slotsReleased) {
      current = await f.calls.settle({ ...input, ...f.mutation(current) });
    } else {
      expect(await f.calls.settle(input)).toEqual(current);
    }
    expect(current).toMatchObject({ phase: 'settled', billedMs: 30_000, slotsReleased: true });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 0 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${active.month}`)))
      .toMatchObject({ pools: { call: { held: 0, used: active.reservedMicroyen + 100 } } });
  });

  it('原価未判明は保留し、後着実績と訂正を差分更新する', async () => {
    const f = await fixture();
    const active = await f.start(await f.reserve());
    f.now += 1000;
    const proof = {
      kind: 'disconnected' as const, connectedAtMs: active.startedAtMs!, disconnectedAtMs: f.now,
      measuredElapsedMs: 1000,
    };
    let current = await f.calls.settle({ ...f.mutation(active), proof });
    expect(current).toMatchObject({ phase: 'pendingSettlement', actualMicroyen: null, slotsReleased: false });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
    await expect(f.reserve()).rejects.toMatchObject({ code: 'CALL_IN_PROGRESS' });
    f.now += 1;
    await expect(f.calls.settle({
      ...f.mutation(current),
      proof: { ...proof, disconnectedAtMs: proof.disconnectedAtMs + 1, measuredElapsedMs: 1001 },
    })).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${active.month}`)))
      .toMatchObject({ pools: { call: { held: active.reservedMicroyen, used: 0 } } });
    current = await f.calls.settle({ ...f.mutation(current), proof, actualMicroyen: 900 });
    expect(current).toMatchObject({ phase: 'settled', actualMicroyen: 900, slotsReleased: true });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 0 });
    current = await f.calls.settle({ ...f.mutation(current), proof, actualMicroyen: 1000 });
    expect(current.actualMicroyen).toBe(1000);
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${active.month}`)))
      .toMatchObject({ pools: { call: { held: 0, used: 1000 } } });
    expect(await f.reserve()).toMatchObject({ phase: 'reserved' });
  });

  it('停止後の精算保留と原価確定が競合しても端末枠を一度だけ解放する', async () => {
    const f = await fixture();
    const active = await f.start(await f.reserve());
    f.now += 5000;
    const proof = {
      kind: 'disconnected' as const, connectedAtMs: active.startedAtMs!, disconnectedAtMs: f.now,
      measuredElapsedMs: 5000,
    };
    const raced = await Promise.allSettled([
      f.calls.settle({ ...f.mutation(active), proof }),
      f.calls.settle({ ...f.mutation(active), proof, actualMicroyen: 700 }),
    ]);
    expect(raced.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    let current = await f.calls.getReservation(active.device, active.reservationId);
    if (current.phase === 'pendingSettlement') {
      expect(current.slotsReleased).toBe(false);
      expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
      await expect(f.reserve()).rejects.toMatchObject({ code: 'CALL_IN_PROGRESS' });
      current = await f.calls.settle({ ...f.mutation(current), proof, actualMicroyen: 700 });
    }
    expect(current).toMatchObject({ phase: 'settled', slotsReleased: true, actualMicroyen: 700 });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 0 });
    expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#MONTH#${active.month}`)))
      .toMatchObject({ pools: { call: { held: 0, used: 700 } } });
    const owner = createHash('sha256').update('device').digest('hex');
    expect(await f.store.read(costGuardKey(`TIME#${owner}#${active.month}`)))
      .toMatchObject({ used: 5000, held: 0 });
  });

  it('旧方式で枠解放済みの未確定記録は後着精算で新しい端末枠を壊さない', async () => {
    const f = await fixture(Date.UTC(2026, 11, 15, 14, 59, 30));
    const active = await f.start(await f.reserve());
    f.now += 1000;
    const proof = {
      kind: 'disconnected' as const, connectedAtMs: active.startedAtMs!, disconnectedAtMs: f.now,
      measuredElapsedMs: 1000,
    };
    const pending = await f.calls.settle({ ...f.mutation(active), proof });
    const deviceHash = createHash('sha256').update(active.device.deviceId).digest('hex');
    const callKey = costGuardKey(`CALL#${pending.reservationId}`);
    const capacityKey = costGuardKey('CALL_CAPACITY');
    const deviceKey = costGuardKey(`DEVICE#${deviceHash}`);
    const usageKey = costGuardKey(`TIME#${deviceHash}#${pending.month}`);
    const monthKey = costGuardKey(`COST#MONTH#${pending.month}`);
    const days = Object.keys(pending.costHoldsByDay);
    expect(days).toHaveLength(2);

    // 旧版の誤解放を模した保存状態をローカルストアにだけ作る。
    await f.store.transact(async (tx) => {
      const current = await tx.get<GuardCallReservation>(callKey);
      const capacity = await tx.get<{ count: number }>(capacityKey);
      const slot = await tx.get<{ reservationId: string | null }>(deviceKey);
      const usage = await tx.get<GuardCounter & { lastUsedAtMs: number }>(usageKey);
      if (!current || current.phase !== 'pendingSettlement' || current.slotsReleased ||
          current.actualMicroyen !== null || current.billedMs === null ||
          !capacity || capacity.count < 1 || slot?.reservationId !== current.reservationId ||
          !usage || usage.held < current.reservedMs) {
        throw new Error('模擬用の保留記録が不正です');
      }
      tx.put(callKey, { ...current, slotsReleased: true });
      tx.put(capacityKey, { count: capacity.count - 1 });
      tx.put(deviceKey, { reservationId: null });
      tx.put(usageKey, {
        ...changeCounter(usage, current.billedMs, -current.reservedMs),
        lastUsedAtMs: f.now,
      });
    });

    expect(await f.store.read(capacityKey)).toMatchObject({ count: 0 });
    expect(await f.store.read(deviceKey)).toMatchObject({ reservationId: null });
    expect(await f.store.read<GuardCounter>(usageKey)).toMatchObject({ used: 1000, held: 0 });
    expect(await f.store.read<GuardCostLedger>(monthKey))
      .toMatchObject({ pools: { call: { held: pending.reservedMicroyen, used: 0 } } });
    for (const day of days) {
      expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#DAY#${day}`)))
        .toMatchObject({ pools: { call: { held: pending.costHoldsByDay[day], used: 0 } } });
    }

    const newer = await f.reserve();
    const legacy = await f.calls.getReservation(pending.device, pending.reservationId);
    const settleInput = {
      ...f.mutation(legacy), proof, actualMicroyen: 900,
    };
    const reconciled = await f.calls.settle(settleInput);
    expect(await f.calls.settle(settleInput)).toEqual(reconciled);

    expect(reconciled).toMatchObject({ phase: 'settled', slotsReleased: true, actualMicroyen: 900 });
    expect(await f.store.read(capacityKey)).toMatchObject({ count: 1 });
    expect(await f.store.read(deviceKey)).toMatchObject({ reservationId: newer.reservationId });
    expect(await f.store.read<GuardCounter & { lastUsedAtMs: number }>(usageKey))
      .toMatchObject({ used: 1000, held: newer.reservedMs });
    expect(await f.store.read<GuardCostLedger>(monthKey))
      .toMatchObject({ pools: { call: { held: newer.reservedMicroyen, used: 900 } } });
    for (const day of days) {
      expect(await f.store.read<GuardCostLedger>(costGuardKey(`COST#DAY#${day}`)))
        .toMatchObject({
          pools: {
            call: {
              held: newer.costHoldsByDay[day] ?? 0,
              used: day === pending.day ? 900 : 0,
            },
          },
        });
    }
    expect(await f.calls.getReservation(newer.device, newer.reservationId)).toMatchObject({ phase: 'reserved' });
    await expect(f.reserve()).rejects.toMatchObject({ code: 'CALL_IN_PROGRESS' });
  });

  it('未接続の停止証拠を精算保留後に接続済みの証拠へ変更しない', async () => {
    const f = await fixture();
    const connecting = await f.calls.markConnecting(f.mutation(await f.reserve()));
    const pending = await f.calls.settle({
      ...f.mutation(connecting), proof: { kind: 'neverConnected', checkedAtMs: f.now },
    });
    await expect(f.calls.settle({
      ...f.mutation(pending),
      proof: { kind: 'disconnected', connectedAtMs: f.now, disconnectedAtMs: f.now, measuredElapsedMs: 0 },
      actualMicroyen: 100,
    })).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
  });

  it('開始失敗は往復・時間を消費せず、検査等の実原価だけ確定する', async () => {
    const f = await fixture();
    const record = await f.calls.markConnecting(f.mutation(await f.reserve()));
    const ended = await f.calls.settle({
      ...f.mutation(record), proof: { kind: 'neverConnected', checkedAtMs: f.now }, actualMicroyen: 50,
    });
    expect(ended).toMatchObject({ billedMs: 0, actualMicroyen: 50, phase: 'settled' });
    expect(await f.reserve()).toMatchObject({ phase: 'reserved' });
  });

  it('接続試行前のneverConnected証跡を接続試行後に受け付けない', async () => {
    const f = await fixture();
    const reserved = await f.reserve();
    f.now += 100;
    const connecting = await f.calls.markConnecting(f.mutation(reserved));
    expect(connecting.connectingAtMs).toBeGreaterThan(reserved.createdAtMs);
    await expect(f.calls.settle({
      ...f.mutation(connecting),
      proof: { kind: 'neverConnected', checkedAtMs: reserved.createdAtMs + 50 },
    })).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    await expect(f.calls.confirmStarted({
      ...f.mutation(connecting),
      connectedAtMs: connecting.connectingAtMs!,
    })).resolves.toMatchObject({ phase: 'active' });
  });

  it('月末は UTC でなく JST 境界より余裕を持って終了し翌月は新規通話にする', async () => {
    const boundary = Date.UTC(2026, 11, 31, 15);
    const f = await fixture(boundary - 20_000);
    const record = await f.reserve('device', CALL_MAX_MS);
    expect(record).toMatchObject({
      month: '2026-12', reservedMs: 20_000, hardStopAtMs: boundary, authorizedUntilMs: boundary - 1000,
    });
    let active = await f.start(record);
    active = await f.calls.extend({ ...f.mutation(active), additionalMs: 60_000 });
    expect(active.authorizedUntilMs).toBe(boundary - 1000);
    f.now = boundary - 1000;
    await f.calls.settle({
      ...f.mutation(active),
      proof: {
        kind: 'disconnected', connectedAtMs: active.startedAtMs!, disconnectedAtMs: f.now,
        measuredElapsedMs: 19_000,
      },
      actualMicroyen: 100,
    });
    f.now = boundary;
    expect(await f.reserve()).toMatchObject({ month: '2027-01' });
  });

  it('月900分は確定と未精算予約を合算し、原価の余裕で時間枠を増やさない', async () => {
    const f = await fixture();
    const owner = createHash('sha256').update('device').digest('hex');
    const key = costGuardKey(`TIME#${owner}#${jstPeriod(f.now).month}`);
    await f.store.transact(async (tx) => {
      await tx.get(key);
      tx.put(key, { used: CALL_MONTHLY_MS - 60_000, held: 0, lastUsedAtMs: f.now });
    });

    const record = await f.reserve('device', CALL_MAX_MS);
    expect(record.reservedMs).toBe(60_000);
    const active = await f.start(record);
    await expect(f.calls.extend({ ...f.mutation(active), additionalMs: 1 }))
      .rejects.toMatchObject({ code: 'USAGE_LIMITED' });
  });

  it('停止遅延による予約超過は全量精算し、月枠超過後の新規予約を拒否する', async () => {
    const f = await fixture();
    const owner = createHash('sha256').update('device').digest('hex');
    const monthlyKey = costGuardKey(`TIME#${owner}#${jstPeriod(f.now).month}`);
    await f.store.transact(async (tx) => {
      await tx.get(monthlyKey);
      tx.put(monthlyKey, { used: CALL_MONTHLY_MS - 60_000, held: 0, lastUsedAtMs: f.now });
    });
    const active = await f.start(await f.reserve('device', 60_000));
    f.now = active.authorizedUntilMs;
    await expect(f.calls.extend({ ...f.mutation(active), additionalMs: 5000 }))
      .rejects.toMatchObject({ code: 'STATE_CHANGED' });
    f.now = active.createdAtMs + 65_000;
    const recovered = await f.calls.reclaim({ ...f.mutation(active), newOwnerId: 'worker' });
    expect(recovered).toMatchObject({ phase: 'stopping', slotsReleased: false, reservedMs: 60_000 });
    expect(recovered.authorizedUntilMs).toBe(active.authorizedUntilMs);
    expect(await f.store.read(monthlyKey)).toMatchObject({
      used: CALL_MONTHLY_MS - 60_000, held: 60_000,
    });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
    await expect(f.reserve()).rejects.toMatchObject({ code: 'CALL_IN_PROGRESS' });
    const input = {
      ...f.mutation(recovered),
      proof: {
        kind: 'disconnected' as const, connectedAtMs: active.startedAtMs!,
        disconnectedAtMs: f.now, measuredElapsedMs: 65_000,
      },
      actualMicroyen: active.reservedMicroyen + 5000,
    };
    const settled = await f.calls.settle(input);
    expect(settled).toMatchObject({
      phase: 'settled', billedMs: 65_000, reservedMs: 60_000,
      authorizedUntilMs: active.authorizedUntilMs, slotsReleased: true,
    });
    expect(await f.calls.settle(input)).toEqual(settled);
    expect(await f.store.read(monthlyKey)).toMatchObject({ used: CALL_MONTHLY_MS + 5000, held: 0 });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 0 });
    await expect(f.reserve()).rejects.toMatchObject({ code: 'USAGE_LIMITED' });
    await expect(f.calls.extend({ ...f.mutation(settled), additionalMs: 5000 }))
      .rejects.toMatchObject({ code: 'STATE_CHANGED' });
  });

  it.each([false, true])('月またぎ停止遅延は月別時間を推測せず保持・監視する（原価内訳=%s）', async (hasCosts) => {
    const boundary = Date.UTC(2026, 11, 31, 15);
    const f = await fixture(boundary - 10_000);
    const active = await f.start(await f.reserve());
    f.now = boundary + 5000;
    const costs = hasCosts ? {
      actualMicroyen: 15_000,
      actualCostByDay: { '2026-12-31': 10_000, '2027-01-01': 5000 },
    } : {};
    const input = {
      ...f.mutation(active),
      proof: {
        kind: 'disconnected' as const, connectedAtMs: active.startedAtMs!,
        disconnectedAtMs: f.now, measuredElapsedMs: 15_000,
      },
      ...costs,
    };
    const pending = await f.calls.settle(input);
    expect(await f.calls.settle(input)).toEqual(pending);
    expect(pending).toMatchObject({
      phase: 'pendingSettlement', slotsReleased: false, billedMs: null, actualMicroyen: null,
      authorizedUntilMs: boundary - 1000,
      settlementHold: {
        reason: 'MONTH_BOUNDARY_EVIDENCE_REQUIRED', measuredElapsedMs: 15_000,
        ...costs,
      },
    });
    const owner = createHash('sha256').update('device').digest('hex');
    expect(await f.store.read(costGuardKey(`TIME#${owner}#2026-12`)))
      .toMatchObject({ used: 0, held: 10_000 });
    expect(await f.store.read(costGuardKey(`TIME#${owner}#2027-01`))).toBeUndefined();
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
    await expect(f.reserve()).rejects.toMatchObject({ code: 'CALL_IN_PROGRESS' });
    const send = vi.fn(async () => {});
    const notifications = new CostGuardNotifications(f.store, { send }, () => f.now);
    const noticeId = `settlement:${active.reservationId}:month-boundary`;
    const read = vi.fn(async () => null);
    const job = new QwenSettlementJob(f.calls, notifications, 1, read);
    expect(await job.run(active.device, active.reservationId)).toBe('manual');
    expect(await job.run(active.device, active.reservationId)).toBe('manual');
    expect(read).not.toHaveBeenCalled();
    expect(await f.calls.getReservation(active.device, active.reservationId)).toEqual(pending);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      'email', expect.objectContaining({ code: 'callSettlementPending', severity: 'critical' }),
      `${noticeId}:email`, expect.any(AbortSignal),
    );
  });

  it('JST 日またぎの原価を両日に予約し、確定内訳なしでは推測配賦しない', async () => {
    const boundary = Date.UTC(2026, 11, 15, 15);
    const f = await fixture(boundary - 10_000);
    const active = await f.start(await f.reserve());
    expect(active.costHoldsByDay).toEqual({ '2026-12-15': 10_100, '2026-12-16': 50_000 });
    f.now += 20_000;
    const proof = {
      kind: 'disconnected' as const, connectedAtMs: active.startedAtMs!, disconnectedAtMs: f.now,
      measuredElapsedMs: 20_000,
    };
    await expect(f.calls.settle({ ...f.mutation(active), proof, actualMicroyen: 20_000 }))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    const pending = await f.calls.settle({ ...f.mutation(active), proof });
    expect(pending.phase).toBe('pendingSettlement');
    await f.calls.settle({
      ...f.mutation(pending), proof, actualMicroyen: 20_000,
      actualCostByDay: { '2026-12-15': 8000, '2026-12-16': 12_000 },
    });
    expect(await f.store.read<GuardCostLedger>(costGuardKey('COST#DAY#2026-12-15')))
      .toMatchObject({ pools: { call: { used: 8000, held: 0 } } });
    expect(await f.store.read<GuardCostLedger>(costGuardKey('COST#DAY#2026-12-16')))
      .toMatchObject({ pools: { call: { used: 12_000, held: 0 } } });
    expect(await f.store.read<GuardCostLedger>(costGuardKey('COST#MONTH#2026-12')))
      .toMatchObject({ pools: { call: { used: 20_000, held: 0 } } });
  });

  it('壁時計の経過でなく中継の単調時計の時間を計上する', async () => {
    const f = await fixture();
    const active = await f.start(await f.reserve());
    f.now += 20_000;
    const final = await f.calls.settle({
      ...f.mutation(active), proof: {
        kind: 'disconnected', connectedAtMs: active.startedAtMs!, disconnectedAtMs: f.now,
        measuredElapsedMs: 19_500,
      }, actualMicroyen: 20_000,
    });
    expect(final.billedMs).toBe(19_500);
  });

  it('単価未設定・台帳障害・権利不明・停止時には上流接続の許可を返さない', async () => {
    const f = await fixture();
    f.pricing.mockRejectedValueOnce(new Error('missing'));
    await expect(f.reserve()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    f.premium.mockRejectedValueOnce(new Error('unknown'));
    await expect(f.reserve()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    await f.switches.stop('call', 'safety', 'safetyFailure');
    await expect(f.reserve()).rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
    const current = await f.switches.read('call');
    await f.switches.changeManual('call', 'on', 'off', current.revision, 'admin', 'recovery');
    vi.spyOn(f.store, 'transact').mockRejectedValueOnce(new Error('write failed'));
    await expect(f.reserve()).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
  });

  it('原価予約失敗では枠を残さず、成功応答喪失後の再送は二重予約しない', async () => {
    const f = await fixture();
    f.pricing.mockResolvedValueOnce({
      revision: 'price-1', microyenPerMinute: 60_000, setupMicroyen: 100,
      budget: { dayMicroyen: 1, monthMicroyen: 1 },
    });
    await expect(f.reserve()).rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toBeUndefined();
    const original = f.store.transact.bind(f.store);
    vi.spyOn(f.store, 'transact').mockImplementationOnce(async (action) => {
      await original(action);
      throw new Error('response lost');
    });
    const input = f.reserveInput();
    await expect(f.calls.reserve(input)).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.calls.reserve(input)).toMatchObject({ phase: 'reserved' });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
  });

  it('稼働中停止後のリース更新は拒否し、切断確認まで予約を保持する', async () => {
    const f = await fixture();
    const active = await f.start(await f.reserve());
    await f.switches.stop('call', 'incident', 'aiFailure');
    await expect(f.calls.extend({ ...f.mutation(active), additionalMs: 0 }))
      .rejects.toMatchObject({ code: 'FEATURE_PAUSED' });
    expect(await f.store.read(costGuardKey('CALL_CAPACITY'))).toMatchObject({ count: 1 });
  });
});

describe('DynamoDB の原子的な保護', () => {
  it('sales の旧 revision なし項目にも状態CASを行い、監査と検知を一緒に確定する', async () => {
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
        return { Item: { switch: 'sales', state: 'on', reason: 'release' } };
      }
      return {};
    });
    const store = new DynamoCostGuardStore('switches', { send } as unknown as DynamoDBDocumentClient);
    const switches = new CostGuardSwitches(store, () => Date.UTC(2026, 11, 15));
    const stopped = await switches.stop('sales', 'failure', 'purchaseFailure');
    const command = send.mock.calls.map(([value]) => value).find((value) => value instanceof TransactWriteCommand);
    expect(command).toBeInstanceOf(TransactWriteCommand);
    const items = (command as TransactWriteCommand).input.TransactItems!;
    const state = items.find((item) => item.Put?.Item?.pk === 'FEATURE_SWITCH')?.Put;
    const audit = items.find((item) => item.Put?.Item?.pk === 'AUDIT#sales')?.Put;
    expect(state).toMatchObject({
      ConditionExpression: 'attribute_exists(#pk) AND attribute_not_exists(#revision) AND #state = :state',
      ExpressionAttributeValues: { ':state': 'on' },
      Item: { state: 'off', revision: stopped.revision },
    });
    expect(audit?.Item).toMatchObject({ changedBy: 'auto', reason: 'incident', revision: stopped.revision });
    expect(items.some((item) => String(item.Put?.Item?.pk).startsWith('GUARD_DETECTION#'))).toBe(true);
    expect(send.mock.calls.filter(([value]) => value instanceof GetCommand)
      .every(([value]) => (value as GetCommand).input.ConsistentRead)).toBe(true);
  });

  it('sales の検知再送は読取集合を条件確認し、手動再開後の状態を返す', async () => {
    const detectionId = 'purchase-failure-replay';
    const currentRevision = '22222222-2222-4222-8222-222222222222';
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand && command.input.Key?.pk === 'GUARD_DETECTION#sales') {
        return { Item: { result: { switch: 'sales', state: 'off', revision: '11111111-1111-4111-8111-111111111111', causes: [] } } };
      }
      if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
        return { Item: { switch: 'sales', state: 'on', revision: currentRevision } };
      }
      return {};
    });
    const store = new DynamoCostGuardStore('switches', { send } as unknown as DynamoDBDocumentClient);
    const result = await new CostGuardSwitches(store, () => Date.UTC(2026, 11, 15))
      .stop('sales', detectionId, 'purchaseFailure');
    expect(result).toMatchObject({ state: 'on', revision: currentRevision });
    const command = send.mock.calls.map(([value]) => value).find((value) => value instanceof TransactWriteCommand);
    expect(command).toBeInstanceOf(TransactWriteCommand);
    const items = (command as TransactWriteCommand).input.TransactItems!;
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.ConditionCheck !== undefined)).toBe(true);
    expect(items.find((item) => item.ConditionCheck?.Key?.pk === 'FEATURE_SWITCH')?.ConditionCheck)
      .toMatchObject({
        ExpressionAttributeValues: { ':revision': currentRevision, ':state': 'on' },
      });
  });

  it('条件競合だけを再試行し、記録障害を枠超過や成功にしない', async () => {
    const failure = new TransactionCanceledException({
      message: 'conflict', $metadata: {}, CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
    });
    let writes = 0;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof TransactWriteCommand) {
        if (++writes === 1) throw failure;
      }
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    await store.transact(async (tx) => {
      const key = costGuardKey('test');
      await tx.get(key);
      tx.put(key, { count: 1 });
    });
    expect(writes).toBe(2);
    send.mockRejectedValueOnce(new Error('storage failure'));
    await expect(store.read(costGuardKey('test'))).rejects.toThrow('storage failure');
  });
});

describe('原価と時刻の境界', () => {
  it('JST 月初をミリ秒精度で切り替え、原価予算に有料・Premium・体験数を反映する', () => {
    const boundary = Date.UTC(2026, 11, 31, 15);
    expect(jstPeriod(boundary - 1).month).toBe('2026-12');
    expect(jstPeriod(boundary).month).toBe('2027-01');
    expect(monthlyGuardBudget(0, 0, 0)).toBe(60_000_000_000);
    expect(monthlyGuardBudget(100, 10, 5)).toBe(97_080_000_000);
    expect(() => monthlyGuardBudget(1, 2, 0)).toThrow();
  });
});
