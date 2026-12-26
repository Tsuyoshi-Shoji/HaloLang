import { ScanCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { errors } from '../domain/api-error.js';
import { isUuid } from '../domain/chat-request.js';
import type { PlanChangeMonitorObservation } from './plan-change-monitor.js';

export type PlanChangeScanScope = {
  readonly operation: 'collect';
  readonly table: string;
  readonly resourceId: string;
  readonly jobId: string;
  readonly runId: string;
  readonly scheduledAtMs: number;
  readonly acceptBeforeMs: number;
};

// 実際の暗号化・鍵管理・耐久保存は別途接続が必要。
export interface PlanChangeScanCursorCodec {
  seal(scope: PlanChangeScanScope, plaintext: string): Promise<string>;
  open(scope: PlanChangeScanScope, token: string): Promise<string>;
}

type Key = { pk: string; sk: string };
type State = {
  version: 2; scope: PlanChangeScanScope; keys: Key[];
  counts: PlanChangeMonitorObservation; checkedAtMs: number;
};
export type PlanChangeScanResult =
  | { status: 'complete'; counts: PlanChangeMonitorObservation }
  | { status: 'incomplete' | 'scan_failed'; nextCursor: string | null };

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function planChangeScanCommand(table: string, cursor?: Record<string, unknown>): ScanCommand {
  return new ScanCommand({
    TableName: table,
    ConsistentRead: true,
    FilterExpression: 'begins_with(pk, :owner) AND begins_with(sk, :intent)',
    ProjectionExpression: 'sk, #status, expiresAtMs',
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: { ':owner': 'OWNER#device:', ':intent': 'PLAN_CHANGE_INTENT#' },
    Limit: 25,
    ...(cursor ? { ExclusiveStartKey: cursor } : {}),
  });
}

export function accumulatePlanChangePage(
  counts: PlanChangeMonitorObservation, items: Record<string, unknown>[] | undefined,
): PlanChangeMonitorObservation {
  if (items !== undefined && !Array.isArray(items)) throw errors.unavailable();
  const next = { ...counts };
  for (const item of items ?? []) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.sk !== 'string' || !item.sk.startsWith('PLAN_CHANGE_INTENT#') ||
        !integer(item.expiresAtMs) ||
        typeof item.status !== 'string' ||
        !['issued', 'awaiting_store', 'completed', 'reconcile_required'].includes(item.status)) {
      throw errors.unavailable();
    }
    if (item.status === 'issued' && item.expiresAtMs <= counts.observedFromMs) next.expiredIssued++;
    if (item.status === 'awaiting_store') {
      next.awaitingStore++;
      if (item.expiresAtMs <= counts.observedFromMs) next.expiredAwaitingStore++;
    }
    if (item.status === 'reconcile_required') next.reconcileRequired++;
  }
  if (!countsValid(next)) throw errors.unavailable();
  return next;
}

function keyValid(value: unknown): value is Key {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 2 || !('pk' in value) || !('sk' in value) ||
      typeof value.pk !== 'string' || typeof value.sk !== 'string') return false;
  return [value.pk, value.sk].every((part, index) =>
    part.length > 0 && Buffer.byteLength(part, 'utf8') <= (index === 0 ? 2048 : 1024) &&
    Buffer.from(part, 'utf8').toString('utf8') === part);
}

function sameKey(a: Key, b: Key): boolean {
  return a.pk === b.pk && a.sk === b.sk;
}

function keysValid(value: unknown): value is Key[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  const seen = new Set<string>();
  for (const key of value) {
    if (!keyValid(key)) return false;
    const identity = JSON.stringify([key.pk, key.sk]);
    if (seen.has(identity)) return false;
    seen.add(identity);
  }
  return true;
}

function countsValid(value: unknown): value is PlanChangeMonitorObservation {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 5) return false;
  const c = value as Record<string, unknown>;
  return integer(c.observedFromMs) && integer(c.expiredIssued) && integer(c.awaitingStore) &&
    integer(c.expiredAwaitingStore) && integer(c.reconcileRequired) && c.expiredAwaitingStore <= c.awaitingStore;
}

function validScope(scope: PlanChangeScanScope): boolean {
  return !!scope && scope.operation === 'collect' &&
    [scope.table, scope.resourceId, scope.jobId].every((s) =>
      typeof s === 'string' && /^[A-Za-z0-9._:/#-]{1,512}$/.test(s)) &&
    isUuid(scope.runId) && integer(scope.scheduledAtMs) && integer(scope.acceptBeforeMs) &&
    scope.scheduledAtMs <= scope.acceptBeforeMs;
}

function sameScope(a: unknown, b: PlanChangeScanScope): boolean {
  if (!a || typeof a !== 'object' || Array.isArray(a) || Object.keys(a).length !== 7) return false;
  const v = a as Record<string, unknown>;
  return Object.entries(b).every(([key, value]) => v[key] === value);
}

// 未接続の集計部品。部分件数は公開せず、確定・配送には別途条件付き保存が必要。
export class PlanChangeMonitorScan {
  constructor(
    private readonly database: DynamoDBDocumentClient,
    private readonly codec: PlanChangeScanCursorCodec,
    private readonly maxPages: number,
    private readonly clock: () => number = Date.now,
  ) {
    if (!integer(maxPages) || maxPages === 0) throw errors.unavailable();
  }

  async collect(scope: PlanChangeScanScope, token: string | null = null): Promise<PlanChangeScanResult> {
    if (!validScope(scope)) throw errors.unavailable();
    scope = Object.freeze({ ...scope });
    const now = this.clock();
    if (!integer(now) || now < scope.scheduledAtMs || now > scope.acceptBeforeMs) throw errors.unavailable();
    let counts: PlanChangeMonitorObservation = {
      observedFromMs: now, expiredIssued: 0, awaitingStore: 0, expiredAwaitingStore: 0, reconcileRequired: 0,
    };
    let keys: Key[] = [];
    let checkedAtMs = now;
    if (token !== null) {
      if (typeof token !== 'string' || !token || Buffer.byteLength(token, 'utf8') > 131072) throw errors.unavailable();
      try {
        const plaintext = await this.codec.open(scope, token);
        if (typeof plaintext !== 'string' || Buffer.byteLength(plaintext, 'utf8') > 32768) throw errors.unavailable();
        const state: unknown = JSON.parse(plaintext);
        if (!state || typeof state !== 'object' || Array.isArray(state) || Object.keys(state).length !== 5 ||
            !('version' in state) || state.version !== 2 || !('scope' in state) || !sameScope(state.scope, scope) ||
            !('keys' in state) || !keysValid(state.keys) || !('counts' in state) || !countsValid(state.counts) ||
            !('checkedAtMs' in state) || !integer(state.checkedAtMs) ||
            state.counts.observedFromMs < scope.scheduledAtMs ||
            state.checkedAtMs < state.counts.observedFromMs || state.checkedAtMs > now) {
          throw errors.unavailable();
        }
        keys = state.keys;
        counts = state.counts;
        checkedAtMs = now;
      } catch {
        throw errors.unavailable();
      }
    }

    let checkpoint = token;
    for (let pages = 0; pages < this.maxPages; pages++) {
      let page;
      try {
        page = await this.database.send(planChangeScanCommand(scope.table, keys[keys.length - 1]));
      } catch {
        return { status: 'scan_failed', nextCursor: checkpoint };
      }
      const next = accumulatePlanChangePage(counts, page.Items);
      if (!countsValid(next)) throw errors.unavailable();
      const checkedAt = this.clock();
      if (!integer(checkedAt) || checkedAt < checkedAtMs || checkedAt > scope.acceptBeforeMs) throw errors.unavailable();
      checkedAtMs = checkedAt;
      if (page.LastEvaluatedKey === undefined ||
          (page.LastEvaluatedKey !== null && typeof page.LastEvaluatedKey === 'object' &&
           !Array.isArray(page.LastEvaluatedKey) && Object.keys(page.LastEvaluatedKey).length === 0)) {
        return { status: 'complete', counts: next };
      }
      const nextKey = page.LastEvaluatedKey;
      if (!keyValid(nextKey) || keys.some((key) => sameKey(key, nextKey))) {
        throw errors.unavailable();
      }
      keys = [...keys, nextKey];
      counts = next;
      const state: State = { version: 2, scope, keys, counts, checkedAtMs };
      const plaintext = JSON.stringify(state);
      if (Buffer.byteLength(plaintext, 'utf8') > 32768) throw errors.unavailable();
      try {
        checkpoint = await this.codec.seal(scope, plaintext);
      } catch {
        throw errors.unavailable();
      }
      if (typeof checkpoint !== 'string' || !checkpoint || Buffer.byteLength(checkpoint, 'utf8') > 131072) {
        throw errors.unavailable();
      }
    }
    return { status: 'incomplete', nextCursor: checkpoint };
  }
}
