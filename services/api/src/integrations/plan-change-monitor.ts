import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { isUuid } from '../domain/chat-request.js';
import { accumulatePlanChangePage, planChangeScanCommand } from './plan-change-monitor-scan.js';
import { errors } from '../domain/api-error.js';

export type PlanChangeMonitorObservation = {
  readonly observedFromMs: number;
  readonly expiredIssued: number;
  readonly awaitingStore: number;
  readonly expiredAwaitingStore: number;
  readonly reconcileRequired: number;
};

export interface PlanChangeMonitorSender {
  // 未完配送の全再試行期間、同じ deliveryId を配送先で重複排除し、配送確認後だけ完了する。
  send(deliveryId: string, counts: PlanChangeMonitorObservation, signal: AbortSignal): Promise<void>;
}

export type PlanChangeCursorContext = {
  // 信頼済み設定から実リソースとジョブを一意に識別する。
  readonly resourceId: string;
  readonly jobId: string;
};

export type PlanChangeCursorScope = PlanChangeCursorContext & {
  readonly table: string;
  readonly operation: 'retryPending' | 'purgeCompleted';
};

// 専用鍵・認証付き暗号・用途結合・鍵失効を検証し、32KiB の平文に対応する実装が必要。
// このインターフェース自体は実装や安全性を保証しない。
export interface PlanChangeCursorCodec {
  sealMonitorCursor(scope: PlanChangeCursorScope, plaintext: string): Promise<string>;
  openMonitorCursor(scope: PlanChangeCursorScope, token: string): Promise<string>;
}

export type PlanChangeRetryResult = {
  // complete は走査の完了のみを意味し、稼働中リースや新規追加を否定しない。
  readonly status: 'complete' | 'incomplete' | 'item_failed' | 'scan_failed';
  readonly nextCursor: string | null;
  // retried は今回の件数、他の件数は走査開始からの累積。
  readonly retried: number;
  readonly itemFailures: number;
  readonly activeLeases: number;
};

export type PlanChangePurgeResult = {
  readonly status: 'complete' | 'incomplete' | 'item_failed' | 'scan_failed';
  readonly nextCursor: string | null;
  readonly removed: number;
  readonly itemFailures: number;
};

type CursorKey = { readonly pk: string; readonly sk: string };
type CursorState = { readonly cursor: CursorKey; readonly itemFailures: number; readonly activeLeases: number };

type MonitorRecord = {
  readonly pk: string;
  readonly sk: 'RUN';
  readonly deliveryId: string;
  readonly scheduledAtMs: number;
  readonly acceptBeforeMs: number;
  readonly counts: PlanChangeMonitorObservation;
  readonly status: 'pending' | 'delivering' | 'delivered' | 'clear';
  readonly ttlAt?: number;
  readonly retainUntilMs?: number;
  readonly leaseOwner?: string;
  readonly leaseUntilMs?: number;
};

function validInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validKey(value: unknown): value is CursorKey {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 2 || !('pk' in value) || !('sk' in value) ||
      typeof value.pk !== 'string' || typeof value.sk !== 'string') return false;
  return [value.pk, value.sk].every((part, index) =>
    part.length > 0 && Buffer.byteLength(part, 'utf8') <= (index === 0 ? 2048 : 1024) &&
    Buffer.from(part, 'utf8').toString('utf8') === part);
}

function readRecord(value: Record<string, unknown>, pk: string): MonitorRecord {
  const counts = value.counts;
  if (value.pk !== pk || value.sk !== 'RUN' || typeof value.deliveryId !== 'string' ||
      !isUuid(value.deliveryId) ||
      !validInteger(value.scheduledAtMs) || !validInteger(value.acceptBeforeMs) ||
      value.acceptBeforeMs < value.scheduledAtMs ||
      !['pending', 'delivering', 'delivered', 'clear'].includes(String(value.status)) ||
      !counts || typeof counts !== 'object' || Array.isArray(counts)) throw errors.unavailable();
  const data = counts as Record<string, unknown>;
  if (Object.keys(data).length !== 5 || !validInteger(data.observedFromMs) ||
      !validInteger(data.expiredIssued) || !validInteger(data.awaitingStore) ||
      !validInteger(data.expiredAwaitingStore) || !validInteger(data.reconcileRequired) ||
      data.expiredAwaitingStore > data.awaitingStore) throw errors.unavailable();
  const hasPending = data.expiredIssued > 0 || data.awaitingStore > 0 || data.reconcileRequired > 0;
  if ((value.status === 'clear') === hasPending) throw errors.unavailable();
  if (value.status === 'clear' || value.status === 'delivered') {
    if (!validInteger(value.retainUntilMs) || value.retainUntilMs < value.acceptBeforeMs ||
        !validInteger(value.ttlAt) || value.ttlAt <= Math.floor(value.retainUntilMs / 1000)) {
      throw errors.unavailable();
    }
  } else if (value.ttlAt !== undefined || value.retainUntilMs !== undefined) {
    throw errors.unavailable();
  }
  if (value.status === 'delivering' &&
      (typeof value.leaseOwner !== 'string' || !isUuid(value.leaseOwner) ||
       !validInteger(value.leaseUntilMs))) throw errors.unavailable();
  return value as MonitorRecord;
}

export class PlanChangeMonitor {
  constructor(
    private readonly table: string,
    private readonly sender: PlanChangeMonitorSender,
    private readonly maxPages: number,
    private readonly leaseMs: number,
    private readonly deliveryTimeoutMs: number,
    private readonly completedRetentionMs: number,
    private readonly clock: () => number = Date.now,
    private readonly database = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  ) {
    if (!table || !validInteger(maxPages) || maxPages === 0 ||
        !validInteger(leaseMs) || leaseMs === 0 ||
        !validInteger(deliveryTimeoutMs) || deliveryTimeoutMs === 0 ||
        deliveryTimeoutMs >= leaseMs ||
        !validInteger(completedRetentionMs) || completedRetentionMs === 0) throw errors.unavailable();
  }

  // 認証済みスケジューラーは同一実行の日時と受付期限を再送でも変えない。
  // 未完配送だけは受付期限後も既存レコードから再送し、完了・削除後の後着は拒否する。
  async run(runId: string, scheduledAtMs: number, acceptBeforeMs: number): Promise<PlanChangeMonitorObservation> {
    return this.runRecord(runId, scheduledAtMs, acceptBeforeMs);
  }

  private async runRecord(
    runId: string, scheduledAtMs: number, acceptBeforeMs: number, expectedDeliveryId?: string,
  ): Promise<PlanChangeMonitorObservation> {
    if (!isUuid(runId) || !validInteger(scheduledAtMs) ||
        !validInteger(acceptBeforeMs) || acceptBeforeMs < scheduledAtMs) throw errors.validation();
    const pk = `PLAN_CHANGE_MONITOR#${runId}`;
    const key = { pk, sk: 'RUN' };
    try {
      const existing = await this.database.send(new GetCommand({
        TableName: this.table, Key: key, ConsistentRead: true,
      }));
      let record: MonitorRecord;
      if (existing.Item) {
        record = readRecord(existing.Item, pk);
        if (record.scheduledAtMs !== scheduledAtMs || record.acceptBeforeMs !== acceptBeforeMs) {
          throw errors.unavailable();
        }
        if (expectedDeliveryId !== undefined && record.deliveryId !== expectedDeliveryId) throw errors.unavailable();
      } else {
        if (expectedDeliveryId !== undefined) throw errors.unavailable();
        const now = this.now();
        if (now < scheduledAtMs || now > acceptBeforeMs) throw errors.unavailable();
        const counts = await this.scan(now);
        const savedAt = this.now();
        if (savedAt > acceptBeforeMs || savedAt < scheduledAtMs) throw errors.unavailable();
        const hasPending = counts.expiredIssued > 0 || counts.awaitingStore > 0 ||
          counts.reconcileRequired > 0;
        record = {
          ...key, sk: 'RUN', deliveryId: randomUUID(), scheduledAtMs, acceptBeforeMs, counts,
          status: hasPending ? 'pending' : 'clear',
          ...(hasPending ? {} : this.completedRetention(savedAt, acceptBeforeMs)),
        };
        await this.database.send(new PutCommand({
          TableName: this.table, Item: record, ConditionExpression: 'attribute_not_exists(pk)',
        }));
      }
      if (record.status === 'clear' || record.status === 'delivered') {
        const now = this.now();
        if (now < scheduledAtMs || now > acceptBeforeMs) throw errors.unavailable();
        return record.counts;
      }
      const now = this.now();
      const leaseUntilMs = now + this.leaseMs;
      if (!validInteger(leaseUntilMs)) throw errors.unavailable();
      const leaseOwner = randomUUID();
      await this.database.send(new UpdateCommand({
        TableName: this.table,
        Key: key,
        UpdateExpression: 'SET #status = :delivering, leaseOwner = :owner, leaseUntilMs = :until',
        ConditionExpression: 'deliveryId = :deliveryId AND (#status = :pending OR (#status = :delivering AND leaseUntilMs <= :now))',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':pending': 'pending', ':delivering': 'delivering',
          ':owner': leaseOwner, ':until': leaseUntilMs, ':now': now, ':deliveryId': record.deliveryId,
        },
      }));
      await this.deliver(record.deliveryId, record.counts);
      const completedAt = this.now();
      const { ttlAt, retainUntilMs } = this.completedRetention(completedAt, acceptBeforeMs);
      await this.database.send(new UpdateCommand({
        TableName: this.table,
        Key: key,
        UpdateExpression: 'SET #status = :delivered, ttlAt = :ttlAt, retainUntilMs = :retainUntilMs REMOVE leaseOwner, leaseUntilMs',
        ConditionExpression: 'deliveryId = :deliveryId AND #status = :delivering AND leaseOwner = :owner AND leaseUntilMs > :now',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':delivering': 'delivering', ':delivered': 'delivered',
          ':owner': leaseOwner, ':now': completedAt, ':deliveryId': record.deliveryId,
          ':ttlAt': ttlAt, ':retainUntilMs': retainUntilMs,
        },
      }));
      return record.counts;
    } catch {
      throw errors.unavailable();
    }
  }

  // 認証付き暗号のカーソルはログに出さず保全し、失敗時は入力カーソルから再送する。
  async retryPending(
    codec: PlanChangeCursorCodec, context: PlanChangeCursorContext, cursorToken: string | null = null,
  ): Promise<PlanChangeRetryResult> {
    let retried = 0;
    let itemFailures = 0;
    let activeLeases = 0;
    let cursor: CursorKey | undefined;
    try {
      const scope = this.cursorScope(context, 'retryPending');
      if (cursorToken !== null) {
        const state = await this.openCursor(codec, scope, cursorToken);
        cursor = state.cursor;
        itemFailures = state.itemFailures;
        activeLeases = state.activeLeases;
      }
      let nextCursor = cursorToken;
      for (let pages = 0; pages < this.maxPages; pages++) {
        let page;
        try {
          page = await this.database.send(new ScanCommand({
            TableName: this.table,
            ConsistentRead: true,
            FilterExpression: 'begins_with(pk, :prefix) AND sk = :run AND (#status = :pending OR #status = :delivering)',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':prefix': 'PLAN_CHANGE_MONITOR#', ':run': 'RUN',
              ':pending': 'pending', ':delivering': 'delivering',
            },
            Limit: 25,
            ...(cursor ? { ExclusiveStartKey: cursor } : {}),
          }));
        } catch {
          return { status: 'scan_failed', nextCursor, retried, itemFailures, activeLeases };
        }
        for (const item of page.Items ?? []) {
          try {
            if (typeof item.pk !== 'string' || !item.pk.startsWith('PLAN_CHANGE_MONITOR#')) {
              throw errors.unavailable();
            }
            const runId = item.pk.slice('PLAN_CHANGE_MONITOR#'.length);
            if (!isUuid(runId)) throw errors.unavailable();
            const record = readRecord(item, item.pk);
            if (record.status !== 'pending' && record.status !== 'delivering') throw errors.unavailable();
            if (record.status === 'delivering' && record.leaseUntilMs! > this.now()) {
              activeLeases++;
              if (!validInteger(activeLeases)) throw errors.unavailable();
              continue;
            }
            await this.runRecord(runId, record.scheduledAtMs, record.acceptBeforeMs, record.deliveryId);
            retried++;
          } catch {
            itemFailures++;
            if (!validInteger(itemFailures)) throw errors.unavailable();
          }
        }
        if (!page.LastEvaluatedKey) {
          return {
            status: itemFailures ? 'item_failed' : 'complete',
            nextCursor: null, retried, itemFailures, activeLeases,
          };
        }
        const key = page.LastEvaluatedKey;
        if (!validKey(key)) throw errors.unavailable();
        cursor = key;
        nextCursor = await this.sealCursor(codec, scope, { cursor, itemFailures, activeLeases });
      }
      return { status: 'incomplete', nextCursor, retried, itemFailures, activeLeases };
    } catch {
      throw errors.unavailable();
    }
  }

  // TTL は物理削除を保証しないため、この処理も定期実行し失敗を監視する。
  async purgeCompleted(
    codec: PlanChangeCursorCodec, context: PlanChangeCursorContext, cursorToken: string | null = null,
  ): Promise<PlanChangePurgeResult> {
    let removed = 0;
    let itemFailures = 0;
    let cursor: CursorKey | undefined;
    try {
      const scope = this.cursorScope(context, 'purgeCompleted');
      if (cursorToken !== null) {
        const state = await this.openCursor(codec, scope, cursorToken);
        if (state.activeLeases !== 0) throw errors.unavailable();
        cursor = state.cursor;
        itemFailures = state.itemFailures;
      }
      const now = Math.floor(this.now() / 1000);
      let nextCursor = cursorToken;
      for (let pages = 0; pages < this.maxPages; pages++) {
        let page;
        try {
          page = await this.database.send(new ScanCommand({
            TableName: this.table,
            ConsistentRead: true,
            FilterExpression: 'begins_with(pk, :prefix) AND sk = :run AND ttlAt <= :now AND (#status = :clear OR #status = :delivered)',
            ProjectionExpression: 'pk, sk, deliveryId, #status, ttlAt, acceptBeforeMs, retainUntilMs',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':prefix': 'PLAN_CHANGE_MONITOR#', ':run': 'RUN', ':now': now,
              ':clear': 'clear', ':delivered': 'delivered',
            },
            Limit: 25,
            ...(cursor ? { ExclusiveStartKey: cursor } : {}),
          }));
        } catch {
          return { status: 'scan_failed', nextCursor, removed, itemFailures };
        }
        for (const item of page.Items ?? []) {
          try {
            if (typeof item.pk !== 'string' || !item.pk.startsWith('PLAN_CHANGE_MONITOR#') ||
                !isUuid(item.pk.slice('PLAN_CHANGE_MONITOR#'.length)) || item.sk !== 'RUN' ||
                typeof item.deliveryId !== 'string' || !isUuid(item.deliveryId) ||
                (item.status !== 'clear' && item.status !== 'delivered') ||
                !validInteger(item.ttlAt) || item.ttlAt > now ||
                !validInteger(item.acceptBeforeMs) ||
                !validInteger(item.retainUntilMs) || item.retainUntilMs < item.acceptBeforeMs ||
                item.ttlAt <= Math.floor(item.retainUntilMs / 1000)) throw errors.unavailable();
            await this.database.send(new DeleteCommand({
              TableName: this.table,
              Key: { pk: item.pk, sk: 'RUN' },
              ConditionExpression: 'deliveryId = :deliveryId AND #status = :status AND ttlAt = :ttl AND acceptBeforeMs = :acceptBefore AND retainUntilMs = :retainUntil AND ttlAt <= :now',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':deliveryId': item.deliveryId, ':status': item.status, ':ttl': item.ttlAt,
                ':acceptBefore': item.acceptBeforeMs, ':retainUntil': item.retainUntilMs, ':now': now,
              },
            }));
            removed++;
          } catch {
            itemFailures++;
            if (!validInteger(itemFailures)) throw errors.unavailable();
          }
        }
        if (!page.LastEvaluatedKey) {
          return { status: itemFailures ? 'item_failed' : 'complete', nextCursor: null, removed, itemFailures };
        }
        if (!validKey(page.LastEvaluatedKey)) throw errors.unavailable();
        cursor = page.LastEvaluatedKey;
        nextCursor = await this.sealCursor(codec, scope, { cursor, itemFailures, activeLeases: 0 });
      }
      return { status: 'incomplete', nextCursor, removed, itemFailures };
    } catch {
      throw errors.unavailable();
    }
  }

  private cursorScope(context: PlanChangeCursorContext, operation: PlanChangeCursorScope['operation']): PlanChangeCursorScope {
    if (!context || typeof context.resourceId !== 'string' || typeof context.jobId !== 'string' ||
        !/^[A-Za-z0-9._:/#-]{1,512}$/.test(context.resourceId) ||
        !/^[A-Za-z0-9._:/#-]{1,512}$/.test(context.jobId)) throw errors.unavailable();
    return { table: this.table, operation, resourceId: context.resourceId, jobId: context.jobId };
  }

  private async sealCursor(codec: PlanChangeCursorCodec, scope: PlanChangeCursorScope, state: CursorState): Promise<string> {
    const plaintext = JSON.stringify({ version: 1, ...scope, ...state });
    if (Buffer.byteLength(plaintext, 'utf8') > 32768) throw errors.unavailable();
    const token = await codec.sealMonitorCursor(scope, plaintext);
    if (typeof token !== 'string' || token.length === 0 || Buffer.byteLength(token, 'utf8') > 131072) {
      throw errors.unavailable();
    }
    return token;
  }

  private async openCursor(
    codec: PlanChangeCursorCodec, scope: PlanChangeCursorScope, token: string,
  ): Promise<CursorState> {
    if (typeof token !== 'string' || token.length === 0 || Buffer.byteLength(token, 'utf8') > 131072) {
      throw errors.unavailable();
    }
    const plaintext = await codec.openMonitorCursor(scope, token);
    if (typeof plaintext !== 'string' || Buffer.byteLength(plaintext, 'utf8') > 32768) throw errors.unavailable();
    const value: unknown = JSON.parse(plaintext);
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 8 ||
        !('version' in value) || value.version !== 1 || !('table' in value) || value.table !== this.table ||
        !('operation' in value) || value.operation !== scope.operation ||
        !('resourceId' in value) || value.resourceId !== scope.resourceId ||
        !('jobId' in value) || value.jobId !== scope.jobId ||
        !('cursor' in value) || !validKey(value.cursor) ||
        !('itemFailures' in value) || !validInteger(value.itemFailures) ||
        !('activeLeases' in value) || !validInteger(value.activeLeases)) throw errors.unavailable();
    return { cursor: value.cursor, itemFailures: value.itemFailures, activeLeases: value.activeLeases };
  }

  private completedRetention(completedAt: number, acceptBeforeMs: number): {
    retainUntilMs: number; ttlAt: number;
  } {
    const retainedUntil = completedAt + this.completedRetentionMs;
    if (!validInteger(retainedUntil)) throw errors.unavailable();
    const retainUntilMs = Math.max(retainedUntil, acceptBeforeMs);
    return { retainUntilMs, ttlAt: Math.floor(retainUntilMs / 1000) + 1 };
  }

  private now(): number {
    const now = this.clock();
    if (!validInteger(now)) throw errors.unavailable();
    return now;
  }

  private async scan(now: number): Promise<PlanChangeMonitorObservation> {
    let counts = {
      observedFromMs: now, expiredIssued: 0, awaitingStore: 0,
      expiredAwaitingStore: 0, reconcileRequired: 0,
    };
    let cursor: Record<string, unknown> | undefined;
    let pages = 0;
    do {
      if (++pages > this.maxPages) throw errors.unavailable();
      const page = await this.database.send(planChangeScanCommand(this.table, cursor));
      counts = accumulatePlanChangePage(counts, page.Items);
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return counts;
  }

  private async deliver(deliveryId: string, counts: PlanChangeMonitorObservation): Promise<void> {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.sender.send(deliveryId, counts, controller.signal),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => {
            controller.abort();
            reject(errors.unavailable());
          }, this.deliveryTimeoutMs);
        }),
      ]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }
}
