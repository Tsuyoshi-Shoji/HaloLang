import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { isUuid } from '../domain/chat-request.js';
import { errors } from '../domain/api-error.js';
import { accumulatePlanChangePage, planChangeScanCommand } from './plan-change-monitor-scan.js';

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
      } else {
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
          ':owner': leaseOwner, ':now': completedAt,
          ':ttlAt': ttlAt, ':retainUntilMs': retainUntilMs, ':deliveryId': record.deliveryId,
        },
      }));
      return record.counts;
    } catch {
      throw errors.unavailable();
    }
  }

  // TTL は物理削除を保証しないため、この処理も定期実行し失敗を監視する。
  async purgeCompleted(): Promise<number> {
    let removed = 0;
    let pages = 0;
    let cursor: Record<string, unknown> | undefined;
    try {
      const now = Math.floor(this.now() / 1000);
      do {
        if (++pages > this.maxPages) throw errors.unavailable();
        const page = await this.database.send(new ScanCommand({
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
        for (const item of page.Items ?? []) {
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
              ':status': item.status, ':ttl': item.ttlAt,
              ':acceptBefore': item.acceptBeforeMs, ':retainUntil': item.retainUntilMs,
              ':now': now, ':deliveryId': item.deliveryId,
            },
          }));
          removed++;
        }
        cursor = page.LastEvaluatedKey;
      } while (cursor);
      return removed;
    } catch {
      throw errors.unavailable();
    }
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
