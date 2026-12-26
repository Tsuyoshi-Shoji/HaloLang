import { randomUUID } from 'node:crypto';
import { guardConflict, guardInteger, guardUnavailable } from '../domain/cost-guard.js';
import type { GuardKey, GuardStore, GuardTransaction } from '../repositories/cost-guard-store.js';
import { adminActivityRetention, salesActivityKey } from './cost-guard-admin-activity.js';
import { guardFingerprint } from './cost-guard-ledger.js';

// GuardStore の競合動作を確かめる模擬専用。確定時時計と巻戻り不能アンカーの保証ではない。
export const localActivityFenceKey: GuardKey = { pk: 'SALES_ACTIVITY_FENCE', sk: 'CURRENT' };
export const localActivityKeyGenerationKey: GuardKey = { pk: 'SALES_ACTIVITY_KEY', sk: 'CURRENT' };

export type LocalVerifiedActivityPermit = Readonly<{
  actor: string;
  operationId: string;
  epoch: string;
  expectedCounter: number;
  keyGeneration: string;
  confirmedAtMs: number;
  issuedAtMs: number;
  expiresAtMs: number;
}>;
export interface LocalActivityVerifier {
  verify(authToken: string, signedPermit: string): Promise<LocalVerifiedActivityPermit>;
}
export interface LocalActivityClock {
  now(): number | undefined;
}
export type LocalActivityFence = {
  readonly epoch: string;
  readonly counter: number;
  readonly revision?: string;
};
export interface LocalActivityAnchor {
  read(tx: GuardTransaction): Promise<LocalActivityFence | undefined>;
  advance(tx: GuardTransaction, current: LocalActivityFence, nextCounter: number): void;
}

type KeyGeneration = { state: string; generation: string; revision?: string };
type Activity = { lastActivityAtMs: number; revision?: string };
type Operation = { fingerprint: string; expiresAtMs: number; ttlAt: number; revision?: string };

function validFence(value: LocalActivityFence | undefined): asserts value is LocalActivityFence {
  if (!value || typeof value.epoch !== 'string' || !value.epoch ||
      typeof value.revision !== 'string' || !value.revision) throw guardUnavailable();
  guardInteger(value.counter);
}

export class LocalActivityTransactionSimulation {
  constructor(
    private readonly store: GuardStore,
    private readonly verifier: LocalActivityVerifier,
    private readonly clock: LocalActivityClock,
    private readonly anchor: LocalActivityAnchor,
  ) {}

  async confirm(authToken: string, signedPermit: string): Promise<'recorded' | 'replayed'> {
    let permit: LocalVerifiedActivityPermit;
    try { permit = { ...await this.verifier.verify(authToken, signedPermit) }; }
    catch { throw guardUnavailable(); }
    for (const value of [permit.actor, permit.operationId, permit.epoch, permit.keyGeneration]) {
      if (typeof value !== 'string' || !value || value.length > 200) throw guardUnavailable();
    }
    for (const value of [
      permit.expectedCounter, permit.confirmedAtMs, permit.issuedAtMs, permit.expiresAtMs,
    ]) guardInteger(value);
    if (permit.confirmedAtMs > permit.issuedAtMs || permit.expiresAtMs <= permit.issuedAtMs) {
      throw guardUnavailable();
    }
    const operationKey = { pk: 'SALES_ADMIN_ACTIVITY_OP', sk: permit.operationId };
    const auditKey = { pk: 'AUDIT#sales-activity', sk: randomUUID() };
    const fingerprint = guardFingerprint(permit);
    return this.store.transact(async (tx) => {
      const fence = await tx.get<LocalActivityFence>(localActivityFenceKey);
      const anchor = await this.anchor.read(tx);
      const key = await tx.get<KeyGeneration>(localActivityKeyGenerationKey);
      const activity = await tx.get<Activity>(salesActivityKey);
      const operation = await tx.get<Operation>(operationKey);
      validFence(fence);
      validFence(anchor);
      if (fence.epoch !== anchor.epoch || fence.counter !== anchor.counter || fence.epoch !== permit.epoch ||
          !key || key.state !== 'active' || key.generation !== permit.keyGeneration ||
          typeof key.revision !== 'string' || !key.revision) throw guardUnavailable();
      const now = this.clock.now();
      if (now === undefined) throw guardUnavailable();
      guardInteger(now);
      if (permit.issuedAtMs > now || now >= permit.expiresAtMs) throw guardUnavailable();
      if (activity) {
        guardInteger(activity.lastActivityAtMs);
        if (!activity.revision || activity.lastActivityAtMs > now) throw guardUnavailable();
      }
      if (operation) {
        guardInteger(operation.expiresAtMs);
        guardInteger(operation.ttlAt);
        if (typeof operation.revision !== 'string' || !operation.revision ||
            operation.fingerprint !== fingerprint || operation.ttlAt !== Math.ceil(operation.expiresAtMs / 1_000) ||
            now >= operation.expiresAtMs) throw guardConflict();
        if (fence.counter <= permit.expectedCounter ||
            !activity || activity.lastActivityAtMs < permit.confirmedAtMs) throw guardUnavailable();
        tx.validateReadSet();
        return 'replayed';
      }
      if (fence.counter !== permit.expectedCounter) throw guardConflict();
      if (activity) {
        if (permit.confirmedAtMs <= activity.lastActivityAtMs) throw guardConflict();
      }
      const next = guardInteger(fence.counter + 1);
      const retention = adminActivityRetention(now);
      if (await tx.get(auditKey)) throw guardUnavailable();
      const revision = tx.put(salesActivityKey, { lastActivityAtMs: permit.confirmedAtMs });
      tx.put(localActivityFenceKey, { epoch: fence.epoch, counter: next });
      this.anchor.advance(tx, anchor, next);
      tx.put(operationKey, {
        fingerprint, expiresAtMs: retention.operationExpiresAtMs, ttlAt: retention.operationTtlAt,
      });
      tx.put(auditKey, {
        action: 'monitoringConfirmation', actor: permit.actor,
        confirmedAtMs: permit.confirmedAtMs, activityRevision: revision,
        expiresAtMs: retention.auditExpiresAtMs, ttlAt: retention.auditTtlAt,
      });
      return 'recorded';
    });
  }
}
