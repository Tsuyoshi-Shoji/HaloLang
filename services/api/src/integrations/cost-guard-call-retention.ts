import { createHash } from 'node:crypto';
import { guardConflict, guardInteger, guardUnavailable } from '../domain/cost-guard.js';
import type { GuardKey, GuardStore, GuardTransaction } from '../repositories/cost-guard-store.js';
import { costGuardKey } from './cost-guard-ledger.js';

const retentionMs = 83 * 86_400_000;
const batchLimit = 20;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const idHash = (id: string) => {
  if (typeof id !== 'string' || !id || id.length > 200) throw guardUnavailable();
  return hash(id);
};
const metadataKey = (id: string) => costGuardKey(`RETENTION#${idHash(id)}`);
const indexKey = (id: string, index: number) => costGuardKey(`RETENTION_INDEX#${idHash(id)}#${index}`);
const markerKey = (id: string, key: GuardKey) =>
  costGuardKey(`RETENTION_MARKER#${idHash(id)}#${hash(JSON.stringify([key.pk, key.sk]))}`);
export const callRetentionGateKey = costGuardKey('CALL_RETENTION_GATE');

type Metadata = {
  phase: 'open' | 'frozen';
  lastUseAtMs: number;
  count: number;
  cursor: number;
  stopDispatched: boolean;
  freezeRevision?: string;
  frozenPrimaryIndex?: number;
  frozenPrimaryRevision?: string;
  stopRevision?: string;
  revision?: string;
};
type Entry = { target: GuardKey };
type Gate = { blocked: true; deletionPending: number; stopUnconfirmed: number };
type Owner = { deviceId: string; platform: string; callId: string };
export type StopTarget = { reservationId: string; expectedRevision: string; ownerId: string; fence: number };
export type StopDispatchResult = { status: 'accepted'; revision: string } | { status: 'unknown' };

function validateTarget(key: GuardKey): void {
  if (!key || key.sk !== 'STATE' || typeof key.pk !== 'string' ||
      !/^COST_GUARD#(?:CALL#[a-f0-9-]+|(?:START|OP)#[a-f0-9]{64})$/.test(key.pk)) throw guardUnavailable();
}

function primaryOwner(id: string, value: Record<string, unknown> | undefined): Owner {
  if (!value || value.reservationId !== id || typeof value.revision !== 'string' || !value.revision ||
      typeof value.callId !== 'string' || !value.callId || value.callId.length > 200 ||
      !value.device || typeof value.device !== 'object' || Array.isArray(value.device)) throw guardUnavailable();
  const device = value.device as Record<string, unknown>;
  if (typeof device.deviceId !== 'string' || !device.deviceId || device.deviceId.length > 200 ||
      (device.platform !== 'ios' && device.platform !== 'android')) throw guardUnavailable();
  return { deviceId: device.deviceId, platform: device.platform, callId: value.callId };
}

function validateOwner(id: string, key: GuardKey, value: Record<string, unknown>, owner: Owner): void {
  if (typeof value.revision !== 'string' || !value.revision) throw guardUnavailable();
  if (key.pk.startsWith('COST_GUARD#CALL#') && key.pk !== `COST_GUARD#CALL#${id}`) throw guardUnavailable();
  const record = key.pk.startsWith('COST_GUARD#OP#') ? value.result : value;
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      !('reservationId' in record) || record.reservationId !== id) {
    throw guardUnavailable();
  }
  if (key.pk.startsWith('COST_GUARD#START#') &&
      key.pk !== `COST_GUARD#START#${hash(`${owner.deviceId}:${owner.callId}`)}`) throw guardUnavailable();
  if (key.pk.startsWith('COST_GUARD#OP#')) {
    const operationOwner = primaryOwner(id, record as Record<string, unknown>);
    if (operationOwner.deviceId !== owner.deviceId || operationOwner.platform !== owner.platform ||
        operationOwner.callId !== owner.callId) throw guardUnavailable();
  }
}

function validateMetadata(value: Metadata | undefined): asserts value is Metadata {
  if (!value || !['open', 'frozen'].includes(value.phase) ||
      typeof value.stopDispatched !== 'boolean' || typeof value.revision !== 'string' || !value.revision) {
    throw guardUnavailable();
  }
  guardInteger(value.lastUseAtMs);
  guardInteger(value.count);
  guardInteger(value.cursor);
  if (value.cursor > value.count ||
      (value.phase === 'open' && (value.cursor !== 0 || value.stopDispatched || value.freezeRevision !== undefined ||
        value.frozenPrimaryIndex !== undefined || value.frozenPrimaryRevision !== undefined ||
        value.stopRevision !== undefined)) ||
      (value.phase === 'frozen' && (typeof value.freezeRevision !== 'string' || !value.freezeRevision ||
        !Number.isSafeInteger(value.frozenPrimaryIndex) || value.frozenPrimaryIndex! < 0 ||
        value.frozenPrimaryIndex! >= value.count || typeof value.frozenPrimaryRevision !== 'string' ||
        !value.frozenPrimaryRevision ||
        (value.stopDispatched
          ? typeof value.stopRevision !== 'string' || !value.stopRevision
          : value.stopRevision !== undefined)))) {
    throw guardUnavailable();
  }
}

function validateGate(value: Gate | undefined): asserts value is Gate {
  if (!value || value.blocked !== true) throw guardUnavailable();
  guardInteger(value.deletionPending);
  guardInteger(value.stopUnconfirmed);
}

function validatePendingGate(value: Gate | undefined): asserts value is Gate {
  validateGate(value);
  if (value.deletionPending < 1 || value.stopUnconfirmed < 1) throw guardUnavailable();
}

export class CostGuardCallRetention {
  constructor(private readonly store: GuardStore, private readonly clock: () => number = Date.now) {}

  async snapshot(id: string): Promise<Readonly<Metadata>> {
    const meta = await this.store.read<Metadata>(metadataKey(id));
    validateMetadata(meta);
    return meta;
  }

  async initialize(tx: GuardTransaction, id: string, reservedAtMs: number): Promise<void> {
    const now = guardInteger(this.clock());
    guardInteger(reservedAtMs);
    if (reservedAtMs > now) throw guardUnavailable();
    const key = metadataKey(id);
    if (await tx.get(key)) throw guardConflict();
    tx.put(key, { phase: 'open', lastUseAtMs: reservedAtMs, count: 0, cursor: 0, stopDispatched: false });
  }

  async track(tx: GuardTransaction, id: string, target: GuardKey): Promise<void> {
    validateTarget(target);
    const key = metadataKey(id);
    const meta = await tx.get<Metadata>(key);
    validateMetadata(meta);
    if (meta.phase !== 'open') throw guardConflict();
    const targetValue = await tx.get<Record<string, unknown>>(target);
    if (!targetValue) throw guardUnavailable();
    const primary = await tx.get<Record<string, unknown>>(costGuardKey(`CALL#${id}`));
    const owner = primaryOwner(id, primary);
    validateOwner(id, target, targetValue, owner);
    const marker = markerKey(id, target);
    const previous = await tx.get<{ index: number }>(marker);
    if (previous) {
      guardInteger(previous.index);
      if (previous.index >= meta.count) throw guardUnavailable();
      const entry = await tx.get<Entry>(indexKey(id, previous.index));
      if (entry?.target?.pk !== target.pk || entry.target.sk !== target.sk) throw guardUnavailable();
      tx.validateReadSet();
      return;
    }
    const index = indexKey(id, meta.count);
    if (await tx.get(index)) throw guardUnavailable();
    tx.put(index, { target });
    tx.put(marker, { index: meta.count });
    tx.put(key, { ...meta, count: guardInteger(meta.count + 1) });
  }

  async recordUse(tx: GuardTransaction, id: string, confirmedAtMs: number): Promise<void> {
    const now = guardInteger(this.clock());
    guardInteger(confirmedAtMs);
    const key = metadataKey(id);
    const meta = await tx.get<Metadata>(key);
    validateMetadata(meta);
    if (meta.phase !== 'open') throw guardConflict();
    if (confirmedAtMs > now || confirmedAtMs < meta.lastUseAtMs) throw guardUnavailable();
    tx.put(key, { ...meta, lastUseAtMs: confirmedAtMs });
  }

  async freeze(id: string, expectedRevision: string): Promise<void> {
    if (!expectedRevision) throw guardUnavailable();
    await this.store.transact(async (tx) => {
      const key = metadataKey(id);
      const meta = await tx.get<Metadata>(key);
      validateMetadata(meta);
      if (meta.phase === 'frozen' && meta.freezeRevision === expectedRevision) {
        const gate = await tx.get<Gate>(callRetentionGateKey);
        validatePendingGate(gate);
        tx.validateReadSet();
        return;
      }
      if (meta.phase !== 'open' || meta.revision !== expectedRevision) throw guardConflict();
      const now = guardInteger(this.clock());
      if (meta.lastUseAtMs > now || now - meta.lastUseAtMs < retentionMs) throw guardConflict();
      const primary = costGuardKey(`CALL#${id}`);
      validateTarget(primary);
      const marker = await tx.get<{ index: number }>(markerKey(id, primary));
      if (!marker) throw guardUnavailable();
      guardInteger(marker.index);
      if (marker.index >= meta.count) throw guardUnavailable();
      const entry = await tx.get<Entry>(indexKey(id, marker.index));
      if (entry?.target?.pk !== primary.pk || entry.target.sk !== primary.sk) throw guardUnavailable();
      const reservation = await tx.get<Record<string, unknown>>(primary);
      if (!reservation) throw guardUnavailable();
      const owner = primaryOwner(id, reservation);
      validateOwner(id, primary, reservation, owner);
      if (typeof reservation.phase !== 'string' ||
          !['reserved', 'connecting', 'active', 'stopping', 'pendingSettlement'].includes(reservation.phase) ||
          reservation.slotsReleased !== false || reservation.settlementHold !== undefined) throw guardConflict();
      const gate = await tx.get<Gate>(callRetentionGateKey);
      if (gate) validateGate(gate);
      tx.put(callRetentionGateKey, {
        blocked: true,
        deletionPending: guardInteger((gate?.deletionPending ?? 0) + 1),
        stopUnconfirmed: guardInteger((gate?.stopUnconfirmed ?? 0) + 1),
      });
      tx.put(key, {
        ...meta, phase: 'frozen', freezeRevision: expectedRevision,
        frozenPrimaryIndex: marker.index, frozenPrimaryRevision: reservation.revision,
        stopRevision: undefined,
      });
    });
  }

  async dispatchStop(id: string, stop: (target: StopTarget) => Promise<StopDispatchResult>): Promise<void> {
    const target = await this.store.transact(async (tx): Promise<StopTarget | undefined> => {
      const meta = await tx.get<Metadata>(metadataKey(id));
      validateMetadata(meta);
      if (meta.phase !== 'frozen') throw guardConflict();
      if (meta.stopDispatched) {
        const gate = await tx.get<Gate>(callRetentionGateKey);
        validatePendingGate(gate);
        const reservation = await tx.get<Record<string, unknown>>(costGuardKey(`CALL#${id}`));
        primaryOwner(id, reservation);
        if (!reservation || reservation.revision !== meta.stopRevision ||
            !['stopping', 'pendingSettlement'].includes(String(reservation.phase)) ||
            reservation.slotsReleased !== false) throw guardConflict();
        tx.validateReadSet();
        return undefined;
      }
      const gate = await tx.get<Gate>(callRetentionGateKey);
      validatePendingGate(gate);
      const reservation = await tx.get<Record<string, unknown>>(costGuardKey(`CALL#${id}`));
      primaryOwner(id, reservation);
      if (!reservation || typeof reservation.ownerId !== 'string' || !reservation.ownerId ||
          reservation.ownerId.length > 200 || typeof reservation.fence !== 'number' ||
          !['reserved', 'connecting', 'active', 'stopping', 'pendingSettlement'].includes(String(reservation.phase)) ||
          reservation.slotsReleased !== false ||
          (reservation.revision !== meta.frozenPrimaryRevision &&
            !['stopping', 'pendingSettlement'].includes(String(reservation.phase)))) throw guardConflict();
      guardInteger(reservation.fence, 1);
      tx.validateReadSet();
      return {
        reservationId: id, expectedRevision: reservation.revision as string,
        ownerId: reservation.ownerId, fence: reservation.fence,
      };
    });
    if (!target) return;
    const result = await stop(target);
    if (!result || result.status !== 'accepted' || typeof result.revision !== 'string' || !result.revision) {
      throw guardUnavailable();
    }
    await this.store.transact(async (tx) => {
      const key = metadataKey(id);
      const current = await tx.get<Metadata>(key);
      validateMetadata(current);
      if (current.phase !== 'frozen') throw guardConflict();
      if (current.stopDispatched) {
        tx.validateReadSet();
        return;
      }
      const reservation = await tx.get<Record<string, unknown>>(costGuardKey(`CALL#${id}`));
      primaryOwner(id, reservation);
      if (!reservation || reservation.revision !== result.revision ||
          reservation.ownerId !== target.ownerId || reservation.fence !== target.fence ||
          !['stopping', 'pendingSettlement'].includes(String(reservation.phase)) ||
          reservation.slotsReleased !== false) throw guardConflict();
      const gate = await tx.get<Gate>(callRetentionGateKey);
      validatePendingGate(gate);
      tx.put(key, { ...current, stopDispatched: true, stopRevision: result.revision });
    });
  }

  async deletePage(id: string, limit: number, expectedCursor: number):
  Promise<{ remaining: number; trackedComplete: boolean }> {
    guardInteger(limit, 1);
    guardInteger(expectedCursor);
    if (limit > batchLimit) throw guardUnavailable();
    return this.store.transact(async (tx) => {
      const key = metadataKey(id);
      const meta = await tx.get<Metadata>(key);
      validateMetadata(meta);
      if (meta.phase !== 'frozen' || !meta.stopDispatched) throw guardConflict();
      if (meta.cursor !== expectedCursor) throw guardConflict();
      const gate = await tx.get<Gate>(callRetentionGateKey);
      validatePendingGate(gate);
      const primary = costGuardKey(`CALL#${id}`);
      const reservation = await tx.get<Record<string, unknown>>(primary);
      const owner = primaryOwner(id, reservation);
      if (!reservation || reservation.revision !== meta.stopRevision ||
          !['stopping', 'pendingSettlement'].includes(String(reservation.phase)) ||
          reservation.slotsReleased !== false) throw guardConflict();
      const end = Math.min(meta.count, meta.cursor + limit);
      for (let cursor = meta.cursor; cursor < end; cursor++) {
        const primaryIndex = meta.frozenPrimaryIndex!;
        const position = cursor < primaryIndex ? cursor : cursor < meta.count - 1 ? cursor + 1 : primaryIndex;
        const index = indexKey(id, position);
        const entry = await tx.get<Entry>(index);
        if (!entry) throw guardUnavailable();
        validateTarget(entry.target);
        const marker = markerKey(id, entry.target);
        const markerValue = await tx.get<{ index: number }>(marker);
        if (!markerValue || markerValue.index !== position ||
            (position === primaryIndex) !== (entry.target.pk === primary.pk && entry.target.sk === primary.sk)) {
          throw guardUnavailable();
        }
        const target = await tx.get<Record<string, unknown>>(entry.target);
        if (!target) throw guardUnavailable();
        validateOwner(id, entry.target, target, owner);
        tx.delete(entry.target);
        tx.delete(marker);
        tx.delete(index);
      }
      if (end === meta.count) {
        tx.put(callRetentionGateKey, { ...gate, deletionPending: gate.deletionPending - 1 });
        tx.delete(key);
        return { remaining: 0, trackedComplete: true };
      }
      tx.put(key, { ...meta, cursor: end });
      return { remaining: meta.count - end, trackedComplete: false };
    });
  }
}
