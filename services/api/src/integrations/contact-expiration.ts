import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { isContactUuid } from '../domain/contact.js';
import { contactDailyBucketExpiresAt, incrementUnfinishedContactCount, isContactDailyBucket } from './contact-anonymous-count.js';

function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isCursor(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const cursor = value as Record<string, unknown>;
  return Object.keys(cursor).length === 2 &&
    typeof cursor.pk === 'string' && cursor.pk.length > 0 &&
    typeof cursor.sk === 'string' && cursor.sk.length > 0;
}

function isKnownContactKey(pk: string, sk: string): boolean {
  const separator = pk.indexOf('#');
  if (separator <= 0 || separator === pk.length - 1) return false;
  const type = pk.slice(0, separator);
  const identifier = pk.slice(separator + 1);
  switch (type) {
    case 'CASE': return isContactUuid(identifier) && sk === 'CASE';
    case 'CODE': return /^[0-9a-f]{64}$/.test(identifier) && sk === 'CODE';
    case 'IDEM': return /^[0-9a-f]{64}$/.test(identifier) && sk === 'RESULT';
    case 'ISSUANCE': return /^[0-9a-f]{64}$/.test(identifier) && isCalendarDay(sk);
    case 'NOTICE': return isContactUuid(identifier) &&
      (sk === 'PENDING' || (sk.startsWith('REMINDER#') && isCalendarDay(sk.slice(9))));
    case 'AUDIT': {
      const match = /^\d+#(.+)$/.exec(sk);
      return isContactUuid(identifier) && !!match?.[1] && isContactUuid(match[1]);
    }
    case 'PROOF': return isContactUuid(identifier) && sk === 'PROOF';
    case 'GUIDANCE': return isContactUuid(identifier) && sk === 'ATTEMPT';
    default: return false;
  }
}

export class DynamoContactExpiration {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private readonly table: string, private readonly clock = Date.now) {
    if (!table.trim()) throw new Error('問い合わせ専用テーブルが必要です。');
  }

  async deletePage(cursor?: Record<string, unknown>): Promise<{
    deleted: number;
    changed: number;
    cursor?: Record<string, unknown>;
  }> {
    const result = await this.deletePageWithMetrics(cursor);
    return {
      deleted: result.deleted,
      changed: result.changed,
      ...(result.cursor ? { cursor: result.cursor } : {}),
    };
  }

  async deletePageWithMetrics(cursor?: Record<string, unknown>): Promise<{
    deleted: number;
    changed: number;
    oldestDelaySeconds: number;
    cursor?: Record<string, unknown>;
  }> {
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('時刻が不正です。');
    if (cursor !== undefined && !isCursor(cursor)) throw new Error('走査カーソルが不正です。');
    const result = await this.client.send(new ScanCommand({
      TableName: this.table,
      ConsistentRead: true,
      FilterExpression: 'ttlAt <= :now',
      ProjectionExpression: 'pk, sk, ttlAt, purchaseDeletionState, purchaseDeletionMetricVersion',
      ExpressionAttributeValues: { ':now': now },
      Limit: 100,
      ...(cursor ? { ExclusiveStartKey: cursor } : {}),
    }));
    const lastEvaluatedKey: unknown = result.LastEvaluatedKey;
    let nextCursor: Record<string, unknown> | undefined;
    if (lastEvaluatedKey !== undefined) {
      if (lastEvaluatedKey === null || typeof lastEvaluatedKey !== 'object' || Array.isArray(lastEvaluatedKey)) {
        throw new Error('走査カーソルが不正です。');
      }
      const candidate = lastEvaluatedKey as Record<string, unknown>;
      if (Object.keys(candidate).length > 0) {
        if (!isCursor(candidate)) throw new Error('走査カーソルが不正です。');
        if (cursor && candidate.pk === cursor.pk && candidate.sk === cursor.sk) {
          throw new Error('走査カーソルが停滞しています。');
        }
        nextCursor = candidate;
      }
    }
    for (const item of result.Items ?? []) {
      if (typeof item.pk !== 'string' || typeof item.sk !== 'string' || !item.sk ||
          (!isKnownContactKey(item.pk, item.sk) && !isContactDailyBucket(item.pk, item.sk)) ||
          typeof item.ttlAt !== 'number' || !Number.isSafeInteger(item.ttlAt) || item.ttlAt > now) {
        throw new Error('失効対象が不正です。');
      }
      if (isContactDailyBucket(item.pk, item.sk) && item.ttlAt !== contactDailyBucketExpiresAt(item.pk, item.sk)) {
        throw new Error('日次集計の失効期限が不正です。');
      }
      if (item.pk.startsWith('CASE#') &&
          ((item.purchaseDeletionMetricVersion !== undefined &&
            (item.purchaseDeletionMetricVersion !== 1 || item.purchaseDeletionState !== 'pending_review')) ||
            (item.purchaseDeletionState !== undefined && item.purchaseDeletionState !== 'pending_review'))) {
        throw new Error('失効対象が不正です。');
      }
    }
    let deleted = 0;
    let changed = 0;
    let oldestDelaySeconds = 0;
    for (const item of result.Items ?? []) {
      oldestDelaySeconds = Math.max(oldestDelaySeconds, now - item.ttlAt);
      try {
        const isCase = item.pk.startsWith('CASE#') && item.sk === 'CASE';
        if (isCase && item.purchaseDeletionState !== undefined) {
          const deletion = {
            TableName: this.table, Key: { pk: item.pk, sk: item.sk },
            ConditionExpression: `ttlAt = :ttl AND ttlAt <= :now AND purchaseDeletionState = :pending AND ${
              item.purchaseDeletionMetricVersion === 1
                ? 'purchaseDeletionMetricVersion = :metricVersion' : 'attribute_not_exists(purchaseDeletionMetricVersion)'
            }`,
            ExpressionAttributeValues: {
              ':ttl': item.ttlAt, ':now': now, ':pending': 'pending_review',
              ...(item.purchaseDeletionMetricVersion === 1 ? { ':metricVersion': 1 } : {}),
            },
          };
          if (item.purchaseDeletionMetricVersion === 1) {
            await this.client.send(new DeleteCommand(deletion));
          } else {
            await this.client.send(new TransactWriteCommand({
              TransactItems: [{ Delete: deletion }, incrementUnfinishedContactCount(this.table)],
            }));
          }
        } else {
          await this.client.send(new DeleteCommand({
            TableName: this.table,
            Key: { pk: item.pk, sk: item.sk },
            ConditionExpression: `ttlAt = :ttl AND ttlAt <= :now${isCase ? ' AND attribute_not_exists(purchaseDeletionState) AND attribute_not_exists(purchaseDeletionMetricVersion)' : ''}`,
            ExpressionAttributeValues: { ':ttl': item.ttlAt, ':now': now },
          }));
        }
        deleted += 1;
      } catch (error) {
        const conditional = error instanceof Error && (error.name === 'ConditionalCheckFailedException' ||
          (error.name === 'TransactionCanceledException' && 'CancellationReasons' in error &&
            Array.isArray(error.CancellationReasons) &&
            error.CancellationReasons.some((reason: { Code?: string }) => reason.Code === 'ConditionalCheckFailed') &&
            error.CancellationReasons.every((reason: { Code?: string }) =>
              !reason.Code || reason.Code === 'None' || reason.Code === 'ConditionalCheckFailed')));
        if (!conditional) throw error;
        changed += 1;
      }
    }
    return {
      deleted,
      changed,
      oldestDelaySeconds,
      ...(nextCursor ? { cursor: nextCursor } : {}),
    };
  }
}

export interface ContactExpirationCheckpoint {
  readonly complete: boolean;
  readonly retryRequired: boolean;
  readonly cursor?: Record<string, unknown>;
}

export interface ContactExpirationSummary {
  readonly deleted: number;
  readonly changed: number;
  readonly oldestDelaySeconds: number;
  readonly scanFailed: boolean;
  readonly complete: boolean;
  readonly retryRequired: boolean;
}

// カーソルは識別子を含むため、監視には渡さず専用の耐久ストアに保管する。
export async function runContactExpirationCycle(input: {
  readonly expiration: {
    deletePageWithMetrics(cursor?: Record<string, unknown>): Promise<{
      deleted: number;
      changed: number;
      oldestDelaySeconds: number;
      cursor?: Record<string, unknown>;
    }>;
  };
  readonly maxPages: number;
  readonly checkpoint?: ContactExpirationCheckpoint;
}): Promise<{
  summary: ContactExpirationSummary;
  checkpoint: ContactExpirationCheckpoint;
}> {
  if (!Number.isSafeInteger(input.maxPages) || input.maxPages < 1) {
    throw new Error('ページ数が不正です。');
  }
  const saved = input.checkpoint;
  if (
    saved !== undefined &&
    (!saved ||
      typeof saved !== 'object' ||
      Array.isArray(saved) ||
      Object.keys(saved).some(
        (key) => !['complete', 'retryRequired', 'cursor'].includes(key),
      ) ||
      typeof saved.complete !== 'boolean' ||
      typeof saved.retryRequired !== 'boolean' ||
      (saved.cursor !== undefined &&
        (!isCursor(saved.cursor) || saved.complete)))
  ) {
    throw new Error('走査状態が不正です。');
  }
  let checkpoint: ContactExpirationCheckpoint = saved?.complete
    ? { complete: false, retryRequired: false }
    : (saved ?? { complete: false, retryRequired: false });
  let deleted = 0;
  let changed = 0;
  let oldestDelaySeconds = 0;
  let scanFailed = false;
  const seen = new Set<string>();
  const cursorKey = (cursor: Record<string, unknown>) =>
    JSON.stringify([cursor.pk, cursor.sk]);
  if (checkpoint.cursor) seen.add(cursorKey(checkpoint.cursor));
  for (
    let page = 0;
    page < input.maxPages && !checkpoint.complete;
    page += 1
  ) {
    try {
      const result =
        await input.expiration.deletePageWithMetrics(checkpoint.cursor);
      if (
        !result ||
        ![
          result.deleted,
          result.changed,
          result.oldestDelaySeconds,
          deleted + result.deleted,
          changed + result.changed,
        ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
        (result.cursor !== undefined &&
          (!isCursor(result.cursor) || seen.has(cursorKey(result.cursor))))
      ) {
        throw new Error('走査結果が不正です。');
      }
      deleted += result.deleted;
      changed += result.changed;
      oldestDelaySeconds = Math.max(
        oldestDelaySeconds,
        result.oldestDelaySeconds,
      );
      checkpoint = {
        complete: result.cursor === undefined,
        retryRequired: checkpoint.retryRequired || result.changed > 0,
        ...(result.cursor ? { cursor: result.cursor } : {}),
      };
      if (result.cursor) seen.add(cursorKey(result.cursor));
    } catch {
      scanFailed = true;
      checkpoint = { ...checkpoint, retryRequired: true };
      break;
    }
  }
  return {
    summary: {
      deleted,
      changed,
      oldestDelaySeconds,
      scanFailed,
      complete: checkpoint.complete,
      retryRequired: checkpoint.retryRequired,
    },
    checkpoint,
  };
}
