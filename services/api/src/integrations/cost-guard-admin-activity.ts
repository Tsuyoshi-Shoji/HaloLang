import { randomUUID } from 'node:crypto';
import { errors } from '../domain/api-error.js';
import { guardInteger } from '../domain/cost-guard.js';
import type { GuardKey, GuardStore } from '../repositories/cost-guard-store.js';

export const salesActivityKey: GuardKey = { pk: 'SALES_ADMIN_ACTIVITY', sk: 'LATEST' };

type Activity = { readonly lastActivityAtMs: number; readonly revision?: string };
type VerifyAdmin = (token: string) => Promise<string | undefined>;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function adminActivityRetention(occurredAtMs: number) {
  const now = guardInteger(occurredAtMs);
  const operationExpiresAtMs = guardInteger(now + 24 * 60 * 60 * 1_000);
  const auditExpiresAtMs = guardInteger(now + 90 * 24 * 60 * 60 * 1_000);
  return {
    operationExpiresAtMs,
    operationTtlAt: Math.ceil(operationExpiresAtMs / 1_000),
    auditExpiresAtMs,
    auditTtlAt: Math.ceil(auditExpiresAtMs / 1_000),
  };
}

export function isAdminActivityOperationLive(nowMs: number, occurredAtMs: number, expiresAtMs: number): boolean {
  const now = guardInteger(nowMs);
  const retention = adminActivityRetention(occurredAtMs);
  guardInteger(expiresAtMs);
  if (now < occurredAtMs || expiresAtMs !== retention.operationExpiresAtMs) throw errors.unavailable();
  return now < expiresAtMs;
}

function replayDefenseReady(): boolean {
  // 期限切れ後の再送拒否・時計・鍵・遅延の保証が確定するまで書き込まない。
  return false;
}

export class CostGuardAdminActivity {
  constructor(
    private readonly store: GuardStore,
    private readonly verifyAdmin: VerifyAdmin,
    private readonly clock: () => number = Date.now,
  ) {}

  async recordMonitoringConfirmation(token: string, operationId: string): Promise<void> {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
      throw errors.unauthenticated();
    }
    let actor: string | undefined;
    try { actor = await this.verifyAdmin(token); } catch { throw errors.unauthenticated(); }
    if (!actor || !uuid.test(actor)) {
      throw errors.unauthenticated();
    }
    if (typeof operationId !== 'string' || !uuid.test(operationId)) {
      throw errors.validation();
    }
    if (!replayDefenseReady()) throw errors.unavailable();
    try {
      await this.store.transact(async (tx) => {
        const now = guardInteger(this.clock());
        const operationKey = { pk: 'SALES_ADMIN_ACTIVITY_OP', sk: operationId.toLowerCase() };
        const previousOperation = await tx.get<{
          actor: string; occurredAtMs: number; expiresAtMs: number;
        }>(operationKey);
        if (previousOperation) {
          if (previousOperation.actor !== actor ||
              !isAdminActivityOperationLive(now, previousOperation.occurredAtMs, previousOperation.expiresAtMs)) {
            throw errors.unavailable();
          }
          return;
        }
        const previous = await tx.get<Activity>(salesActivityKey);
        if (previous) {
          guardInteger(previous.lastActivityAtMs);
          if (previous.lastActivityAtMs > now ||
              typeof previous.revision !== 'string' || !uuid.test(previous.revision)) throw errors.unavailable();
        }
        const retention = adminActivityRetention(now);
        const auditKey = { pk: 'AUDIT#sales-activity', sk: `${new Date(now).toISOString()}#${randomUUID()}` };
        if (await tx.get(auditKey)) throw errors.unavailable();
        const revision = tx.put(salesActivityKey, { lastActivityAtMs: now });
        tx.put(auditKey, {
          action: 'monitoringConfirmation', actor, occurredAtMs: now, activityRevision: revision,
          expiresAtMs: retention.auditExpiresAtMs, ttlAt: retention.auditTtlAt,
        });
        tx.put(operationKey, {
          actor, occurredAtMs: now, activityRevision: revision,
          expiresAtMs: retention.operationExpiresAtMs, ttlAt: retention.operationTtlAt,
        });
      });
    } catch { throw errors.unavailable(); }
  }
}
