import { createHash, randomUUID } from 'node:crypto';
import {
  CostGuardError, GUARD_RETENTION_MS, type GuardDevice, guardConflict, guardInteger, guardUnavailable, jstPeriod,
} from '../domain/cost-guard.js';
import type { GuardStore, GuardTransaction } from '../repositories/cost-guard-store.js';
import {
  adjustGuardCost, changeCounter, costGuardKey, type GuardBudget, type GuardCounter, guardCounter, guardFingerprint,
} from './cost-guard-ledger.js';
import { CostGuardSwitches } from './cost-guard-switches.js';

type Plan = 'free' | 'standard' | 'premium';
export interface GuardChatAuthority {
  read(device: GuardDevice): Promise<{
    plan: Plan; verifiedAtMs: number; expiresAtMs: number | null; firstTokenAtMs: number;
  }>;
}
export interface GuardChatReserve {
  readonly device: GuardDevice;
  readonly requestId: string;
  readonly operationId: string;
  readonly settingsFingerprint: string;
  readonly occupation: boolean;
}
export interface GuardChatReservation {
  readonly reservationId: string;
  readonly revision: string;
  readonly device: GuardDevice;
  readonly requestId: string;
  readonly settingsFingerprint: string;
  readonly occupation: boolean;
  readonly plan: Plan;
  readonly phase: 'reserved' | 'started' | 'pendingSettlement' | 'settled';
  readonly day: string;
  readonly month: string;
  readonly leaseUntilMs: number;
  readonly reservedMicroyen: number;
  readonly pricingRevision: string;
  readonly actualMicroyen: number | null;
  readonly startedAtMs: number | null;
  readonly lastUsedAtMs: number;
  readonly ttlAt?: number;
}
export interface GuardChatMutation {
  readonly device: GuardDevice;
  readonly reservationId: string;
  readonly operationId: string;
  readonly expectedRevision: string;
}
type Rate = { startsMs: number[]; holds: string[] };
type Memo = { fingerprint: string; result: GuardChatReservation; ttlAt: number };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const recordKey = (id: string) => costGuardKey(`CHAT#${id}`);
const dailyKey = (device: GuardDevice, day: string) => costGuardKey(`CHAT_DAY#${hash(device.deviceId)}#${day}`);
const rateKey = (device: GuardDevice) => costGuardKey(`CHAT_RATE#${hash(device.deviceId)}`);

export class CostGuardChat {
  constructor(
    private readonly store: GuardStore,
    private readonly switches: CostGuardSwitches,
    private readonly authority: GuardChatAuthority,
    // サーバーがモデル・最大出力・検査費から算出する。端末申告額は渡さない。
    private readonly estimate: (input: GuardChatReserve, plan: Plan) => Promise<{
      microyen: number; pricingRevision: string; budget: GuardBudget;
    }>,
    private readonly clock: () => number = Date.now,
  ) {}

  async reserve(input: GuardChatReserve): Promise<GuardChatReservation> {
    if (!input.requestId || input.requestId.length > 200 ||
        !input.settingsFingerprint || input.settingsFingerprint.length > 200 ||
        typeof input.occupation !== 'boolean') throw guardUnavailable();
    return this.operation('reserve', input, async (tx) => {
      const entitlement = await this.authorize(input.device, input.occupation);
      const price = await this.estimate(input, entitlement.plan);
      guardInteger(price.microyen, 1);
      if (!price.pricingRevision) throw guardUnavailable();
      const now = guardInteger(this.clock());
      this.checkAuthority(entitlement, now);
      const period = jstPeriod(now);
      const markerKey = costGuardKey(`CHAT_START#${hash(`${input.device.deviceId}:${input.requestId}`)}`);
      if (await tx.get(markerKey)) throw new CostGuardError('IDEMPOTENCY_CONFLICT', 409);
      const key = dailyKey(input.device, period.day);
      const daily = guardCounter(await tx.get<GuardCounter>(key));
      const limit = entitlement.plan === 'free' ? 20 : 100;
      if (daily.used + daily.held >= limit) {
        throw new CostGuardError('USAGE_LIMITED', 429, Math.max(1, Math.ceil((period.dayEndMs - now) / 1000)));
      }
      const reservationId = randomUUID();
      const rate = await this.rate(tx, input.device, now);
      if (entitlement.plan !== 'free' && rate.startsMs.length + rate.holds.length >= 10) {
        throw new CostGuardError('USAGE_LIMITED', 429, this.rateRetry(rate, now));
      }
      const checkedAt = guardInteger(this.clock());
      this.checkAuthority(entitlement, checkedAt);
      if (checkedAt < now || jstPeriod(checkedAt).day !== period.day) throw guardUnavailable();
      await adjustGuardCost(
        tx, period, entitlement.plan === 'free' ? 'free' : 'paidChat', price.microyen, 0, now, price.budget,
      );
      await tx.get(recordKey(reservationId));
      const record: GuardChatReservation = {
        reservationId, revision: '', device: input.device, requestId: input.requestId,
        settingsFingerprint: input.settingsFingerprint, occupation: input.occupation, plan: entitlement.plan,
        phase: 'reserved', day: period.day, month: period.month,
        leaseUntilMs: Math.min(now + 30_000, period.dayEndMs, entitlement.expiresAtMs ?? Number.MAX_SAFE_INTEGER),
        reservedMicroyen: price.microyen, pricingRevision: price.pricingRevision,
        actualMicroyen: null, startedAtMs: null, lastUsedAtMs: now,
      };
      tx.put(key, { ...changeCounter(daily, 0, 1), lastUsedAtMs: now });
      tx.put(rateKey(input.device), {
        ...rate, holds: entitlement.plan === 'free' ? rate.holds : [...rate.holds, reservationId],
      });
      tx.put(markerKey, { reservationId });
      return this.save(tx, record);
    });
  }

  async startGeneration(input: GuardChatMutation): Promise<GuardChatReservation> {
    return this.mutate('startGeneration', input, async (tx, record) => {
      const authority = await this.authorize(record.device, record.occupation);
      const now = guardInteger(this.clock());
      this.checkAuthority(authority, now);
      if (record.phase !== 'reserved' || record.leaseUntilMs <= now ||
          record.plan !== authority.plan || record.day !== jstPeriod(now).day) throw guardConflict();
      const key = dailyKey(record.device, record.day);
      const previous = await tx.get<GuardCounter>(key);
      if (!previous) throw guardUnavailable();
      const rate = await this.rate(tx, record.device, now);
      if (record.plan !== 'free' && !rate.holds.includes(record.reservationId)) throw guardUnavailable();
      const checkedAt = guardInteger(this.clock());
      this.checkAuthority(authority, checkedAt);
      if (checkedAt < now || record.leaseUntilMs <= checkedAt ||
          record.day !== jstPeriod(checkedAt).day) throw guardConflict();
      const daily = changeCounter(guardCounter(previous), 1, -1);
      tx.put(key, { ...daily, lastUsedAtMs: now,
        ...(daily.held ? {} : { ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) }) });
      tx.put(rateKey(record.device), {
        startsMs: record.plan === 'free' ? rate.startsMs : [...rate.startsMs, now],
        holds: rate.holds.filter((id) => id !== record.reservationId),
        ...(rate.holds.filter((id) => id !== record.reservationId).length
          ? {} : { ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) }),
      });
      return this.save(tx, { ...record, phase: 'started', startedAtMs: now });
    });
  }

  async settle(input: GuardChatMutation & {
    providerStopped: true; actualMicroyen?: number;
  }): Promise<GuardChatReservation> {
    if (input.providerStopped !== true) throw guardUnavailable();
    return this.mutate('settle', input, (tx, record) => this.finish(tx, record, input.actualMicroyen));
  }

  async reclaim(input: GuardChatMutation & {
    providerStopped: true; actualMicroyen?: number;
  }): Promise<GuardChatReservation> {
    if (input.providerStopped !== true) throw guardUnavailable();
    return this.mutate('reclaim', input, async (tx, record) => {
      if (this.clock() < record.leaseUntilMs) throw guardConflict();
      return this.finish(tx, record, input.actualMicroyen);
    });
  }

  async getReservation(device: GuardDevice, reservationId: string): Promise<GuardChatReservation> {
    try {
      const record = await this.store.read<GuardChatReservation>(recordKey(reservationId));
      if (!record || record.device.deviceId !== device.deviceId || record.device.platform !== device.platform ||
          (record.phase === 'settled' && record.lastUsedAtMs + GUARD_RETENTION_MS <= this.clock())) {
        throw new CostGuardError('NOT_FOUND', 404);
      }
      return record;
    } catch (error) { throw error instanceof CostGuardError ? error : guardUnavailable(); }
  }

  private async finish(tx: GuardTransaction, record: GuardChatReservation, actual?: number) {
    const now = guardInteger(this.clock());
    if (actual !== undefined) guardInteger(actual);
    if (record.phase === 'reserved') {
      const key = dailyKey(record.device, record.day);
      const previous = await tx.get<GuardCounter>(key);
      if (!previous) throw guardUnavailable();
      const daily = changeCounter(guardCounter(previous), 0, -1);
      tx.put(key, { ...daily, lastUsedAtMs: now,
        ...(daily.held ? {} : { ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) }) });
      const rate = await this.rate(tx, record.device, now);
      const holds = rate.holds.filter((id) => id !== record.reservationId);
      tx.put(rateKey(record.device), { ...rate, holds,
        ...(holds.length ? {} : { ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) }) });
    }
    const actualMicroyen = actual ?? record.actualMicroyen;
    if (actualMicroyen !== null) {
      await adjustGuardCost(
        tx, record, record.plan === 'free' ? 'free' : 'paidChat',
        record.actualMicroyen === null ? -record.reservedMicroyen : 0,
        actualMicroyen - (record.actualMicroyen ?? 0), now,
      );
    }
    const settled = this.save(tx, {
      ...record, actualMicroyen, phase: actualMicroyen === null ? 'pendingSettlement' : 'settled',
      ...(actualMicroyen === null ? {} : { ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) }),
    });
    if (actualMicroyen !== null) {
      const markerKey = costGuardKey(`CHAT_START#${hash(`${record.device.deviceId}:${record.requestId}`)}`);
      const marker = await tx.get<{ reservationId: string }>(markerKey);
      if (marker?.reservationId !== record.reservationId) throw guardUnavailable();
      tx.put(markerKey, { reservationId: record.reservationId, ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) });
    }
    return settled;
  }

  private async mutate(
    name: string, input: GuardChatMutation,
    action: (tx: GuardTransaction, record: GuardChatReservation) => Promise<GuardChatReservation>,
  ) {
    return this.operation(name, input, async (tx) => {
      const record = await tx.get<GuardChatReservation>(recordKey(input.reservationId));
      if (!record || record.device.deviceId !== input.device.deviceId || record.device.platform !== input.device.platform) {
        throw new CostGuardError('NOT_FOUND', 404);
      }
      if (record.revision !== input.expectedRevision) throw guardConflict();
      return action(tx, record);
    });
  }

  private async operation(
    name: string, input: { device: GuardDevice; operationId: string },
    action: (tx: GuardTransaction) => Promise<GuardChatReservation>,
  ) {
    if (!input.device?.deviceId || !['ios', 'android'].includes(input.device.platform) ||
        !input.operationId || input.operationId.length > 200) throw guardUnavailable();
    const key = costGuardKey(`CHAT_OP#${hash(`${input.device.deviceId}:${input.operationId}`)}`);
    const fingerprint = guardFingerprint({ name, input });
    try {
      return await this.store.transact(async (tx) => {
        const previous = await tx.get<Memo>(key);
        if (previous) {
          if (previous.fingerprint !== fingerprint) throw new CostGuardError('IDEMPOTENCY_CONFLICT', 409);
          if (previous.ttlAt * 1000 <= this.clock()) throw new CostGuardError('NOT_FOUND', 404);
          return previous.result;
        }
        const result = await action(tx);
        tx.put(key, { fingerprint, result, ttlAt: Math.floor((this.clock() + GUARD_RETENTION_MS) / 1000) });
        return result;
      });
    } catch (error) { throw error instanceof CostGuardError ? error : guardUnavailable(); }
  }

  private save(tx: GuardTransaction, record: GuardChatReservation): GuardChatReservation {
    const value = { ...record, lastUsedAtMs: guardInteger(this.clock()) };
    return { ...value, revision: tx.put(recordKey(record.reservationId), value) };
  }

  private async rate(tx: GuardTransaction, device: GuardDevice, now: number): Promise<Rate> {
    const previous = await tx.get<Rate>(rateKey(device));
    if (!previous) return { startsMs: [], holds: [] };
    if (!Array.isArray(previous.startsMs) || !Array.isArray(previous.holds) ||
        previous.holds.some((id) => typeof id !== 'string')) throw guardUnavailable();
    for (const time of previous.startsMs) {
      guardInteger(time);
      if (time > now) throw guardUnavailable();
    }
    return { startsMs: previous.startsMs.filter((time) => time > now - 60_000), holds: previous.holds };
  }

  private rateRetry(rate: Rate, now: number): number {
    return rate.startsMs.length ? Math.max(1, Math.ceil((Math.min(...rate.startsMs) + 60_000 - now) / 1000)) : 30;
  }

  private async authorize(device: GuardDevice, occupation: boolean) {
    const value = await this.authority.read(device);
    const now = guardInteger(this.clock());
    this.checkAuthority(value, now);
    if (occupation && value.plan === 'free') throw new CostGuardError('FEATURE_NOT_AVAILABLE', 403);
    await this.switches.assertAllowed(value.plan === 'free' ? 'chatFree' : 'chatPaid', value.firstTokenAtMs);
    if (occupation) await this.switches.assertAllowed('occupation');
    return value;
  }

  private checkAuthority(value: Awaited<ReturnType<GuardChatAuthority['read']>>, now: number): void {
    if (!value || !['free', 'standard', 'premium'].includes(value.plan)) throw guardUnavailable();
    guardInteger(value.verifiedAtMs);
    if (value.verifiedAtMs > now || now - value.verifiedAtMs > 30_000) throw guardUnavailable();
    if (value.plan !== 'free' &&
        (value.expiresAtMs === null || guardInteger(value.expiresAtMs) <= now)) {
      throw new CostGuardError('FEATURE_NOT_AVAILABLE', 403);
    }
  }
}
