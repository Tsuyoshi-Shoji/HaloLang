import { createHash, randomUUID } from 'node:crypto';
import {
  CALL_MAX_MS, CALL_MONTHLY_MS, CostGuardError, GUARD_RETENTION_MS,
  type GuardCallApi, type GuardCallMutation, type GuardCallReservation, type GuardCallReserve,
  type GuardClosureProof, type GuardDevice, type GuardEntitlementReader,
  guardConflict, guardInteger, guardUnavailable, jstPeriod,
} from '../domain/cost-guard.js';
import type { GuardStore, GuardTransaction } from '../repositories/cost-guard-store.js';
import {
  adjustGuardCost, changeCounter, costGuardKey, type GuardBudget, type GuardCounter,
  guardCallCost, guardCounter, guardFingerprint,
} from './cost-guard-ledger.js';
import type { GuardCallPermitVerifier } from './cost-guard-call-permit.js';
import { CostGuardSwitches } from './cost-guard-switches.js';
import { callRetentionGateKey } from './cost-guard-call-retention.js';
import { enqueueGuardNotice } from './cost-guard-notifications.js';

export interface GuardCallPricing {
  readonly revision: string;
  readonly microyenPerMinute: number;
  readonly setupMicroyen: number;
  readonly budget: GuardBudget;
}
export interface GuardCallOptions {
  readonly leaseMs: number;
  readonly stopMarginMs: number;
  readonly entitlement: GuardEntitlementReader;
  readonly switches: CostGuardSwitches;
  readonly permitVerifier: GuardCallPermitVerifier;
  readonly pricing: () => Promise<GuardCallPricing>;
  readonly clock?: () => number;
}
type Operation = { fingerprint: string; result: GuardCallReservation; ttlAt: number };
type OperationReplayValidator = (tx: GuardTransaction, previous: Operation) => Promise<void>;
type StartPermitRecord = { expiresAtMs: number; ttlAt: number };
type DeviceSlot = { reservationId: string | null };
type Capacity = { count: number };
type Usage = GuardCounter & { lastUsedAtMs: number; ttlAt?: number };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const callKey = (id: string) => costGuardKey(`CALL#${id}`);
const startPermitKey = (id: string) => costGuardKey(`START_PERMIT#${digest(id)}`);
const deviceKey = (device: GuardDevice) => costGuardKey(`DEVICE#${digest(device.deviceId)}`);
const usageKey = (device: GuardDevice, month: string) =>
  costGuardKey(`TIME#${digest(device.deviceId)}#${month}`);
const capacityKey = costGuardKey('CALL_CAPACITY');

function validateDevice(device: GuardDevice): void {
  if (!device || typeof device.deviceId !== 'string' || !device.deviceId || device.deviceId.length > 200 ||
      !['ios', 'android'].includes(device.platform)) throw guardUnavailable();
}

function validateText(value: string): void {
  if (typeof value !== 'string' || !value || value.length > 200) throw guardUnavailable();
}

function validateReservation(record: GuardCallReservation): void {
  validateDevice(record.device);
  if (!['reserved', 'connecting', 'active', 'stopping', 'pendingSettlement', 'settled'].includes(record.phase) ||
      typeof record.revision !== 'string' || !record.revision ||
      typeof record.slotsReleased !== 'boolean') throw guardUnavailable();
  for (const value of [
    record.fence, record.createdAtMs, record.authorizedUntilMs, record.leaseUntilMs, record.hardStopAtMs,
    record.reservedMs, record.reservedMicroyen, record.lastUsedAtMs,
  ]) guardInteger(value);
  for (const value of [record.connectingAtMs, record.startedAtMs, record.closedAtMs, record.billedMs, record.actualMicroyen]) {
    if (value !== null) guardInteger(value);
  }
}

export class CostGuardCalls implements GuardCallApi {
  private readonly clock: () => number;
  constructor(private readonly store: GuardStore, private readonly options: GuardCallOptions) {
    guardInteger(options.leaseMs, 1);
    guardInteger(options.stopMarginMs, 1);
    if (options.leaseMs > 30_000 || options.stopMarginMs >= CALL_MAX_MS ||
        !options.permitVerifier || typeof options.permitVerifier.verify !== 'function') throw guardUnavailable();
    this.clock = options.clock ?? Date.now;
  }

  get switches(): CostGuardSwitches { return this.options.switches; }

  async reserve(input: GuardCallReserve): Promise<GuardCallReservation> {
    return (await this.acquire(input)).reservation;
  }

  // 再送では以前の結果を返すが、新しい上流接続を開始する権限を与えない。
  async acquire(input: GuardCallReserve): Promise<{ acquired: boolean; reservation: GuardCallReservation }> {
    let acquired = false;
    validateDevice(input.device);
    for (const text of [input.callId, input.operationId, input.ownerId, input.settingsFingerprint]) validateText(text);
    if (typeof input.permit !== 'string' || !input.permit) throw guardUnavailable();
    const permitExpiresAtMs = this.options.permitVerifier.verify({
      device: input.device, callId: input.callId, permit: input.permit,
    });
    guardInteger(input.requestedMs, 1);
    if (typeof input.occupation !== 'boolean') throw guardUnavailable();
    const result = await this.operation('reserve', input, async (tx) => {
      acquired = true;
      await this.assertRetentionGateOpen(tx);
      const authority = await this.authorize(input.device, input.occupation);
      const pricing = await this.pricing();
      const now = this.now();
      if (now >= permitExpiresAtMs) throw guardUnavailable();
      this.checkFresh(authority.verifiedAtMs, now);
      const period = jstPeriod(now);
      const markerKey = costGuardKey(`START#${digest(`${input.device.deviceId}:${input.callId}`)}`);
      if (await tx.get(markerKey)) throw new CostGuardError('IDEMPOTENCY_CONFLICT', 409);
      const slot = await tx.get<DeviceSlot>(deviceKey(input.device));
      if (slot && slot.reservationId !== null) throw new CostGuardError('CALL_IN_PROGRESS', 409);
      const capacity = await tx.get<Capacity>(capacityKey);
      const count = capacity ? guardInteger(capacity.count) : 0;
      if (count >= 20) throw new CostGuardError('CALL_CAPACITY', 503, 60);
      const monthlyKey = usageKey(input.device, period.month);
      const usage = guardCounter(await tx.get<Usage>(monthlyKey));
      const available = CALL_MONTHLY_MS - usage.used - usage.held;
      if (available <= this.options.stopMarginMs) {
        throw new CostGuardError('USAGE_LIMITED', 429, Math.max(1, Math.ceil((period.monthEndMs - now) / 1000)));
      }
      const hardStopAtMs = Math.min(now + CALL_MAX_MS, period.monthEndMs, authority.expiresAtMs);
      const reservedMs = Math.min(input.requestedMs, available, hardStopAtMs - now);
      const authorizedUntilMs = now + reservedMs - this.options.stopMarginMs;
      if (authorizedUntilMs <= now) throw guardUnavailable();
      const costHoldsByDay = this.costSlices(now, now + reservedMs, pricing);
      const reservedMicroyen = Object.values(costHoldsByDay).reduce((sum, value) => guardInteger(sum + value), 0);
      for (const [day, amount] of Object.entries(costHoldsByDay)) {
        await adjustGuardCost(tx, { day, month: period.month }, 'call', amount, 0, now, pricing.budget);
      }
      const reservationId = randomUUID();
      const key = callKey(reservationId);
      await tx.get(key);
      const permitKey = startPermitKey(reservationId);
      await tx.get(permitKey);
      const record: GuardCallReservation = {
        reservationId, device: input.device, callId: input.callId, ownerId: input.ownerId,
        settingsFingerprint: input.settingsFingerprint, occupation: input.occupation,
        revision: '', fence: 1, phase: 'reserved', createdAtMs: now,
        connectingAtMs: null, startedAtMs: null, authorizedUntilMs,
        leaseUntilMs: Math.min(now + this.options.leaseMs, authorizedUntilMs),
        hardStopAtMs, month: period.month, day: period.day, reservedMs, reservedMicroyen,
        costHoldsByDay, actualCostByDay: null,
        pricingRevisions: [pricing.revision],
        billedMs: null, actualMicroyen: null, closedAtMs: null, slotsReleased: false, lastUsedAtMs: now,
      };
      const result = this.save(tx, record);
      tx.put(permitKey, {
        expiresAtMs: permitExpiresAtMs,
        ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000),
      });
      tx.put(markerKey, { reservationId });
      tx.put(deviceKey(input.device), { reservationId });
      tx.put(capacityKey, { count: count + 1 });
      tx.put(monthlyKey, { ...changeCounter(usage, 0, reservedMs), lastUsedAtMs: now });
      return result;
    }, async (tx) => {
      acquired = false;
      tx.validateReadSet();
    });
    if (this.now() >= permitExpiresAtMs) throw guardUnavailable();
    return { acquired, reservation: result };
  }

  async markConnecting(input: GuardCallMutation): Promise<GuardCallReservation> {
    const result = await this.mutate('markConnecting', input, async (tx, current, now) => {
      await this.assertRetentionGateOpen(tx);
      this.requireLive(current, now);
      if (current.phase !== 'reserved') throw guardConflict();
      const permitExpiresAtMs = await this.startPermitExpiry(tx, current.reservationId);
      if (now >= permitExpiresAtMs) throw guardUnavailable();
      await this.authorize(current.device, current.occupation);
      const checkedAtMs = this.now();
      this.requireLive(current, checkedAtMs);
      if (checkedAtMs >= permitExpiresAtMs) throw guardUnavailable();
      return this.save(tx, { ...current, phase: 'connecting', connectingAtMs: checkedAtMs });
    }, async (tx, previous) => {
      await this.assertRetentionGateOpen(tx);
      const current = await this.load(await tx.get<GuardCallReservation>(callKey(input.reservationId)), input.device);
      const permitExpiresAtMs = await this.startPermitExpiry(tx, input.reservationId);
      if (this.now() >= permitExpiresAtMs) throw guardUnavailable();
      if (previous.result.phase !== 'connecting' || current.phase !== 'connecting' ||
          current.revision !== previous.result.revision) throw guardConflict();
      tx.validateReadSet();
    });
    const permitExpiresAtMs = await this.readStartPermitExpiry(input.reservationId);
    if (this.now() >= permitExpiresAtMs) throw guardUnavailable();
    return result;
  }

  async confirmStarted(input: GuardCallMutation & { connectedAtMs: number }): Promise<GuardCallReservation> {
    return this.mutate('confirmStarted', input, async (tx, current, now) => {
      this.requireLive(current, now);
      guardInteger(input.connectedAtMs);
      if (current.phase !== 'connecting' || current.connectingAtMs === null ||
          input.connectedAtMs < current.connectingAtMs || input.connectedAtMs > now) throw guardConflict();
      const permitExpiresAtMs = await this.startPermitExpiry(tx, current.reservationId);
      if (input.connectedAtMs >= permitExpiresAtMs) throw guardConflict();
      await this.authorize(current.device, current.occupation);
      this.requireLive(current, this.now());
      return this.save(tx, {
        ...current, phase: 'active', startedAtMs: input.connectedAtMs,
        hardStopAtMs: Math.min(current.hardStopAtMs, input.connectedAtMs + CALL_MAX_MS),
      });
    }, async (tx, previous) => {
      const current = await this.load(await tx.get<GuardCallReservation>(callKey(input.reservationId)), input.device);
      const permitExpiresAtMs = await this.startPermitExpiry(tx, input.reservationId);
      if (this.now() >= permitExpiresAtMs) throw guardUnavailable();
      if (previous.result.phase !== 'active' || current.phase !== 'active' ||
          current.revision !== previous.result.revision || current.startedAtMs !== input.connectedAtMs ||
          input.connectedAtMs >= permitExpiresAtMs) throw guardConflict();
      tx.validateReadSet();
    });
  }

  async assertConnectionStartAllowed(
    input: Pick<GuardCallMutation, 'device' | 'reservationId' | 'expectedRevision' | 'fence'>,
  ): Promise<void> {
    validateDevice(input.device);
    for (const text of [input.reservationId, input.expectedRevision]) validateText(text);
    guardInteger(input.fence, 1);
    let permitExpiresAtMs = 0;
    try {
      await this.store.transact(async (tx) => {
        await this.assertRetentionGateOpen(tx);
        const current = await this.load(await tx.get<GuardCallReservation>(callKey(input.reservationId)), input.device);
        if (current.revision !== input.expectedRevision || current.fence !== input.fence) throw guardConflict();
        this.requireLive(current, this.now());
        if (current.phase !== 'connecting') throw guardConflict();
        permitExpiresAtMs = await this.startPermitExpiry(tx, input.reservationId);
        if (this.now() >= permitExpiresAtMs) throw guardUnavailable();
        tx.validateReadSet();
      });
    } catch (error) {
      throw error instanceof CostGuardError ? error : guardUnavailable();
    }
    if (this.now() >= permitExpiresAtMs) throw guardUnavailable();
  }

  async extend(input: GuardCallMutation & { additionalMs: number }): Promise<GuardCallReservation> {
    guardInteger(input.additionalMs);
    return this.mutate('extend', input, async (tx, current, now) => {
      this.requireLive(current, now);
      if (current.phase !== 'active') throw guardConflict();
      const authority = await this.authorize(current.device, current.occupation);
      const pricing = await this.pricing();
      this.requireLive(current, this.now());
      this.checkFresh(authority.verifiedAtMs, this.now());
      const until = Math.min(
        guardInteger(current.authorizedUntilMs + input.additionalMs),
        current.hardStopAtMs - this.options.stopMarginMs,
        authority.expiresAtMs - this.options.stopMarginMs,
      );
      if (until <= now) throw new CostGuardError('FEATURE_NOT_AVAILABLE', 403);
      const heldUntilMs = current.createdAtMs + current.reservedMs;
      const additionalMs = Math.max(0, until + this.options.stopMarginMs - heldUntilMs);
      const key = usageKey(current.device, current.month);
      const usageRecord = await tx.get<Usage>(key);
      if (!usageRecord) throw guardUnavailable();
      const usage = changeCounter(guardCounter(usageRecord), 0, additionalMs);
      if (usage.used + usage.held > CALL_MONTHLY_MS) {
        throw new CostGuardError('USAGE_LIMITED', 429, Math.max(1, Math.ceil((jstPeriod(now).monthEndMs - now) / 1000)));
      }
      const addedHolds = this.costSlices(heldUntilMs, heldUntilMs + additionalMs, { ...pricing, setupMicroyen: 0 });
      const costHoldsByDay = { ...current.costHoldsByDay };
      let additionalCost = 0;
      for (const [day, amount] of Object.entries(addedHolds)) {
        costHoldsByDay[day] = guardInteger((costHoldsByDay[day] ?? 0) + amount);
        additionalCost = guardInteger(additionalCost + amount);
        await adjustGuardCost(tx, { day, month: current.month }, 'call', amount, 0, now, pricing.budget);
      }
      tx.put(key, { ...usage, lastUsedAtMs: now });
      return this.save(tx, {
        ...current, authorizedUntilMs: until,
        leaseUntilMs: Math.min(now + this.options.leaseMs, until),
        reservedMs: guardInteger(current.reservedMs + additionalMs),
        reservedMicroyen: guardInteger(current.reservedMicroyen + additionalCost),
        costHoldsByDay,
        pricingRevisions: [...new Set([...current.pricingRevisions, pricing.revision])],
      });
    });
  }

  async requestStop(input: GuardCallMutation): Promise<GuardCallReservation> {
    return this.mutate('requestStop', input, async (tx, current, now) => {
      if (current.slotsReleased || current.settlementHold) return current;
      return this.save(tx, {
        ...current, phase: 'stopping', authorizedUntilMs: Math.min(current.authorizedUntilMs, now),
      });
    });
  }

  async reclaim(input: GuardCallMutation & { newOwnerId: string }): Promise<GuardCallReservation> {
    validateText(input.newOwnerId);
    return this.mutate('reclaim', input, async (tx, current, now) => {
      if (current.slotsReleased || now < current.leaseUntilMs || input.newOwnerId === current.ownerId) throw guardConflict();
      return this.save(tx, {
        ...current, phase: current.settlementHold ? 'pendingSettlement' : 'stopping',
        ownerId: input.newOwnerId, fence: guardInteger(current.fence + 1),
        leaseUntilMs: now + this.options.leaseMs,
        authorizedUntilMs: Math.min(current.authorizedUntilMs, now),
      });
    });
  }

  async settle(input: GuardCallMutation & {
    proof: GuardClosureProof; actualMicroyen?: number; actualCostByDay?: Readonly<Record<string, number>>;
  }): Promise<GuardCallReservation> {
    return this.mutate('settle', input, async (tx, current, now) => {
      const { closedAtMs, connectedAtMs, billedMs } = this.closure(current, input.proof, now);
      if ((current.slotsReleased || current.closedAtMs !== null) &&
          (closedAtMs !== current.closedAtMs || connectedAtMs !== current.startedAtMs || billedMs !== current.billedMs)) throw guardConflict();
      if (current.settlementHold && (closedAtMs !== current.settlementHold.disconnectedAtMs ||
          billedMs !== current.settlementHold.measuredElapsedMs)) throw guardConflict();
      if (input.actualMicroyen !== undefined) guardInteger(input.actualMicroyen);
      if (input.actualCostByDay !== undefined && input.actualMicroyen === undefined) throw guardUnavailable();
      const lastMonth = jstPeriod(Math.max(current.createdAtMs, closedAtMs - 1)).month;
      if (input.proof.kind === 'disconnected' && lastMonth !== current.month) {
        if (connectedAtMs === null) throw guardUnavailable();
        const observedCost = input.actualMicroyen ?? current.settlementHold?.actualMicroyen;
        const observedSlices = input.actualCostByDay ??
          (input.actualMicroyen === undefined ? current.settlementHold?.actualCostByDay : undefined);
        const actualCostByDay = observedCost !== undefined && observedSlices !== undefined
          ? this.actualSlices(current, closedAtMs, observedCost, observedSlices, true)
          : undefined;
        // 月別の時間は総経過時間から推測しない。証跡を保存し、保留中は枠を解放しない。
        const result = this.save(tx, {
          ...current, phase: 'pendingSettlement', startedAtMs: connectedAtMs, closedAtMs,
          authorizedUntilMs: Math.min(current.authorizedUntilMs, closedAtMs), leaseUntilMs: now,
          settlementHold: {
            reason: 'MONTH_BOUNDARY_EVIDENCE_REQUIRED',
            connectedAtMs,
            disconnectedAtMs: closedAtMs, measuredElapsedMs: billedMs,
            ...(observedCost === undefined ? {} : { actualMicroyen: observedCost }),
            ...(actualCostByDay === undefined ? {} : { actualCostByDay }),
          },
        });
        await enqueueGuardNotice(tx, `settlement:${current.reservationId}:month-boundary`, {
          code: 'callSettlementPending', severity: 'critical', feature: 'call', occurredAtMs: now,
          values: {
            callMs: billedMs,
            ...(observedCost === undefined ? {} : { costMicroyen: observedCost }),
          },
        });
        return result;
      }
      const actualMicroyen = input.actualMicroyen ?? current.actualMicroyen;
      const actualCostByDay = input.actualMicroyen === undefined ? current.actualCostByDay
        : this.actualSlices(current, closedAtMs, input.actualMicroyen, input.actualCostByDay);
      if (!current.slotsReleased && actualMicroyen !== null) {
        const capacity = await tx.get<Capacity>(capacityKey);
        const slot = await tx.get<DeviceSlot>(deviceKey(current.device));
        if (!capacity || guardInteger(capacity.count) < 1 || slot?.reservationId !== current.reservationId) throw guardUnavailable();
        const key = usageKey(current.device, current.month);
        const previous = await tx.get<Usage>(key);
        if (!previous) throw guardUnavailable();
        const usage = changeCounter(guardCounter(previous), billedMs, -current.reservedMs);
        tx.put(key, {
          ...usage, lastUsedAtMs: now,
          ...(usage.held > 0 ? {} : { ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) }),
        });
        tx.put(capacityKey, { count: capacity.count - 1 });
        tx.put(deviceKey(current.device), { reservationId: null, ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) });
      }
      if (actualMicroyen !== null) {
        if (!actualCostByDay) throw guardUnavailable();
        const days = new Set([
          ...Object.keys(current.costHoldsByDay),
          ...Object.keys(current.actualCostByDay ?? {}),
          ...Object.keys(actualCostByDay),
        ]);
        for (const day of days) {
          await adjustGuardCost(
            tx, { day, month: current.month }, 'call',
            current.actualMicroyen === null ? -(current.costHoldsByDay[day] ?? 0) : 0,
            (actualCostByDay[day] ?? 0) - (current.actualCostByDay?.[day] ?? 0), now,
          );
        }
      }
      const result = this.save(tx, {
        ...current, phase: actualMicroyen === null ? 'pendingSettlement' : 'settled',
        startedAtMs: connectedAtMs, closedAtMs, billedMs, actualMicroyen, actualCostByDay,
        slotsReleased: current.slotsReleased || actualMicroyen !== null,
        leaseUntilMs: now, authorizedUntilMs: Math.min(current.authorizedUntilMs, closedAtMs),
        ...(actualMicroyen === null ? {} : { ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) }),
      });
      if (actualMicroyen !== null) {
        const markerKey = costGuardKey(`START#${digest(`${current.device.deviceId}:${current.callId}`)}`);
        const marker = await tx.get<{ reservationId: string }>(markerKey);
        if (marker?.reservationId !== current.reservationId) throw guardUnavailable();
        tx.put(markerKey, { reservationId: current.reservationId, ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) });
      }
      return result;
    });
  }

  async getReservation(device: GuardDevice, reservationId: string): Promise<GuardCallReservation> {
    validateDevice(device);
    validateText(reservationId);
    try { return await this.load(await this.store.read<GuardCallReservation>(callKey(reservationId)), device); }
    catch (error) { throw error instanceof CostGuardError ? error : guardUnavailable(); }
  }

  private async mutate(
    name: string, input: GuardCallMutation,
    action: (tx: GuardTransaction, current: GuardCallReservation, now: number) => Promise<GuardCallReservation>,
    validateReplay?: OperationReplayValidator,
  ): Promise<GuardCallReservation> {
    validateDevice(input.device);
    for (const text of [input.reservationId, input.operationId, input.expectedRevision]) validateText(text);
    guardInteger(input.fence, 1);
    return this.operation(name, input, async (tx) => {
      const current = await this.load(await tx.get<GuardCallReservation>(callKey(input.reservationId)), input.device);
      if (current.revision !== input.expectedRevision || current.fence !== input.fence) throw guardConflict();
      return action(tx, current, this.now());
    }, validateReplay);
  }

  private async operation(
    name: string,
    input: { device: GuardDevice; operationId: string },
    action: (tx: GuardTransaction) => Promise<GuardCallReservation>,
    validateReplay?: OperationReplayValidator,
  ): Promise<GuardCallReservation> {
    const key = costGuardKey(`OP#${digest(`${input.device.deviceId}:${input.operationId}`)}`);
    const fingerprint = guardFingerprint({ name, input });
    try {
      return await this.store.transact(async (tx) => {
        const previous = await tx.get<Operation>(key);
        if (previous) {
          if (previous.ttlAt * 1000 <= this.now()) throw new CostGuardError('NOT_FOUND', 404);
          if (previous.fingerprint !== fingerprint) throw new CostGuardError('IDEMPOTENCY_CONFLICT', 409);
          validateReservation(previous.result);
          await validateReplay?.(tx, previous);
          return previous.result;
        }
        const result = await action(tx);
        tx.put(key, {
          fingerprint, result, ttlAt: Math.floor((this.now() + GUARD_RETENTION_MS) / 1000),
        });
        return result;
      });
    } catch (error) { throw error instanceof CostGuardError ? error : guardUnavailable(); }
  }

  private save(tx: GuardTransaction, value: GuardCallReservation): GuardCallReservation {
    const record = { ...value, lastUsedAtMs: this.now() };
    return { ...record, revision: tx.put(callKey(value.reservationId), record) };
  }

  private async load(value: GuardCallReservation | undefined, device: GuardDevice): Promise<GuardCallReservation> {
    if (!value || value.device?.deviceId !== device.deviceId || value.device?.platform !== device.platform ||
        (value.phase === 'settled' && value.lastUsedAtMs + GUARD_RETENTION_MS <= this.now())) {
      throw new CostGuardError('NOT_FOUND', 404);
    }
    validateReservation(value);
    return value;
  }

  private requireLive(value: GuardCallReservation, now: number): void {
    if (value.slotsReleased || now >= value.leaseUntilMs || now >= value.authorizedUntilMs ||
        !['reserved', 'connecting', 'active'].includes(value.phase)) throw guardConflict();
  }

  private async authorize(device: GuardDevice, occupation: boolean) {
    await this.options.switches.assertAllowed('call');
    if (occupation) await this.options.switches.assertAllowed('occupation');
    const result = await this.options.entitlement.premium(device);
    const now = this.now();
    guardInteger(result.expiresAtMs);
    this.checkFresh(result.verifiedAtMs, now);
    if (!result.entitled || result.expiresAtMs <= now + this.options.stopMarginMs) {
      throw new CostGuardError('FEATURE_NOT_AVAILABLE', 403);
    }
    return result;
  }

  private async startPermitExpiry(tx: GuardTransaction, reservationId: string): Promise<number> {
    const permit = await tx.get<StartPermitRecord>(startPermitKey(reservationId));
    if (!permit) throw guardUnavailable();
    guardInteger(permit.expiresAtMs);
    guardInteger(permit.ttlAt, 1);
    return permit.expiresAtMs;
  }

  private async readStartPermitExpiry(reservationId: string): Promise<number> {
    try {
      const permit = await this.store.read<StartPermitRecord>(startPermitKey(reservationId));
      if (!permit) throw guardUnavailable();
      guardInteger(permit.expiresAtMs);
      guardInteger(permit.ttlAt, 1);
      return permit.expiresAtMs;
    } catch (error) {
      throw error instanceof CostGuardError ? error : guardUnavailable();
    }
  }

  private checkFresh(verifiedAtMs: number, now: number): void {
    guardInteger(verifiedAtMs);
    if (verifiedAtMs > now || now - verifiedAtMs > 30_000) throw guardUnavailable();
  }

  private async assertRetentionGateOpen(tx: GuardTransaction): Promise<void> {
    if (await tx.get(callRetentionGateKey)) throw guardUnavailable();
  }

  private async pricing(): Promise<GuardCallPricing> {
    const pricing = await this.options.pricing();
    validateText(pricing.revision);
    guardInteger(pricing.microyenPerMinute, 1);
    guardInteger(pricing.setupMicroyen);
    guardInteger(pricing.budget.dayMicroyen, 1);
    guardInteger(pricing.budget.monthMicroyen, 1);
    return pricing;
  }

  private costSlices(start: number, end: number, pricing: GuardCallPricing): Record<string, number> {
    const result: Record<string, number> = {};
    for (let cursor = start; cursor < end;) {
      const period = jstPeriod(cursor);
      const next = Math.min(end, period.dayEndMs);
      result[period.day] = guardInteger(guardCallCost(next - cursor, pricing.microyenPerMinute) +
        (cursor === start ? pricing.setupMicroyen : 0));
      cursor = next;
    }
    return result;
  }

  private actualSlices(
    current: GuardCallReservation, closedAtMs: number, amount: number,
    provided?: Readonly<Record<string, number>>,
    allowOtherMonths = false,
  ): Record<string, number> {
    const lastDay = jstPeriod(Math.max(current.createdAtMs, closedAtMs - 1)).day;
    // 日をまたぐ実績を接続時間で推測配賦しない。中継の使用量イベントから確定する。
    if (!provided && lastDay !== current.day) throw guardUnavailable();
    const values = provided ?? { [current.day]: amount };
    if (!values || Array.isArray(values) || Object.keys(values).length === 0 || Object.keys(values).length > 2) {
      throw guardUnavailable();
    }
    let total = 0;
    for (const [day, value] of Object.entries(values)) {
      const timestamp = Date.parse(`${day}T00:00:00+09:00`);
      if (!Number.isSafeInteger(timestamp) || jstPeriod(timestamp).day !== day ||
          day < current.day || day > lastDay || (!allowOtherMonths && day.slice(0, 7) !== current.month)) throw guardUnavailable();
      total = guardInteger(total + guardInteger(value));
    }
    if (total !== amount) throw guardUnavailable();
    return { ...values };
  }

  private closure(current: GuardCallReservation, proof: GuardClosureProof, now: number) {
    if (!proof) throw guardUnavailable();
    if (proof.kind === 'neverConnected') {
      guardInteger(proof.checkedAtMs);
      if (current.startedAtMs !== null || proof.checkedAtMs < current.createdAtMs ||
          proof.checkedAtMs > now ||
          (current.connectingAtMs !== null && proof.checkedAtMs < current.connectingAtMs)) {
        throw guardConflict();
      }
      return { closedAtMs: proof.checkedAtMs, connectedAtMs: null, billedMs: 0 };
    }
    if (proof.kind !== 'disconnected') throw guardUnavailable();
    guardInteger(proof.connectedAtMs);
    guardInteger(proof.disconnectedAtMs);
    // 中継が単調時計で計測した時間を使い、壁時計の跳躍を利用時間にしない。
    guardInteger(proof.measuredElapsedMs);
    if ((current.startedAtMs !== null && current.startedAtMs !== proof.connectedAtMs) ||
        current.connectingAtMs === null || proof.connectedAtMs < current.connectingAtMs ||
        proof.disconnectedAtMs < proof.connectedAtMs || proof.disconnectedAtMs > now) throw guardConflict();
    return {
      closedAtMs: proof.disconnectedAtMs, connectedAtMs: proof.connectedAtMs,
      billedMs: proof.measuredElapsedMs,
    };
  }

  private now(): number { return guardInteger(this.clock()); }
}
