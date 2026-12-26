import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { isContactUuid } from '../domain/contact.js';
import { ContactAdminConflict } from '../handlers/contact-admin.js';
import { incrementDailyUnfinishedContactCount } from './contact-anonymous-count.js';

export class DynamoContactPurchaseDeletionHold {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private readonly table: string, private readonly clock = Date.now) {
    if (!table.trim()) throw new Error('問い合わせ専用テーブルが必要です。');
  }

  // 呼び出し側は、請求者の削除希望と管理者認可を先に確認する。
  async record(caseNumber: string, actor: string, expectedRevision: string): Promise<void> {
    if (!isContactUuid(caseNumber) || !isContactUuid(actor) || !isContactUuid(expectedRevision)) {
      throw new Error('請求情報が不正です。');
    }
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('時刻が不正です。');
    const key = { pk: `CASE#${caseNumber}`, sk: 'CASE' };
    const read = async () => (await this.client.send(new GetCommand({
      TableName: this.table, Key: key, ConsistentRead: true,
    }))).Item;
    const matches = (item: Record<string, unknown> | undefined): boolean =>
      item?.category === 'privacy_request' && item.purchaseDeletionState === 'pending_review' &&
      item.purchaseDeletionFromRevision === expectedRevision && item.purchaseDeletionBy === actor &&
      ['unconfirmed', 'reviewed', 'in_progress'].includes(item.status as string) &&
      typeof item.matchedDeviceId === 'string' && item.matchedDeviceId.length > 0 &&
      typeof item.codeHash === 'string' && /^[0-9a-f]{64}$/.test(item.codeHash) &&
      (item.purchaseDeletionMetricVersion === undefined || item.purchaseDeletionMetricVersion === 1) &&
      typeof item.ttlAt === 'number' && Number.isSafeInteger(item.ttlAt) &&
      item.ttlAt > Math.floor(this.clock() / 1000);
    const item = await read();
    if (matches(item)) return;
    if (!item || item.category !== 'privacy_request' ||
        !['unconfirmed', 'reviewed', 'in_progress'].includes(item.status) ||
        typeof item.ttlAt !== 'number' || !Number.isSafeInteger(item.ttlAt) || item.ttlAt <= now ||
        typeof item.matchedDeviceId !== 'string' || !item.matchedDeviceId ||
        typeof item.codeHash !== 'string' || !/^[0-9a-f]{64}$/.test(item.codeHash) ||
        item.revision !== expectedRevision || item.purchaseDeletionState !== undefined ||
        item.purchaseDeletionMetricVersion !== undefined) {
      throw new ContactAdminConflict();
    }
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.table, Key: key,
            UpdateExpression: 'SET #status = :inProgress, revision = :revision, purchaseDeletionState = :pending, purchaseDeletionFromRevision = :expected, purchaseDeletionBy = :actor, purchaseDeletionMetricVersion = :metricVersion',
            ConditionExpression: '#category = :category AND #status IN (:unconfirmed, :reviewed, :inProgress) AND revision = :expected AND matchedDeviceId = :device AND codeHash = :hash AND ttlAt = :ttl AND ttlAt > :now AND attribute_not_exists(purchaseDeletionState) AND attribute_not_exists(purchaseDeletionMetricVersion)',
            ExpressionAttributeNames: { '#category': 'category', '#status': 'status' },
            ExpressionAttributeValues: {
              ':category': 'privacy_request', ':unconfirmed': 'unconfirmed', ':reviewed': 'reviewed',
              ':inProgress': 'in_progress', ':expected': expectedRevision, ':revision': randomUUID(),
              ':device': item.matchedDeviceId, ':hash': item.codeHash, ':ttl': item.ttlAt, ':now': now,
              ':pending': 'pending_review', ':actor': actor, ':metricVersion': 1,
            },
          } },
          { Put: {
            TableName: this.table,
            Item: {
              pk: `AUDIT#${caseNumber}`, sk: `${now}#${randomUUID()}`, actor,
              operation: 'hold_purchase_deletion', createdAt: now, ttlAt: now + 90 * 86_400,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          incrementDailyUnfinishedContactCount(this.table, item.ttlAt),
        ],
      }));
    } catch (error) {
      if (matches(await read())) return;
      if (error instanceof Error && error.name === 'TransactionCanceledException' &&
          'CancellationReasons' in error && Array.isArray(error.CancellationReasons) &&
          error.CancellationReasons[0]?.Code === 'ConditionalCheckFailed' &&
          error.CancellationReasons.every((reason: { Code?: string }) =>
            !reason.Code || reason.Code === 'None' || reason.Code === 'ConditionalCheckFailed')) throw new ContactAdminConflict();
      throw error;
    }
  }
}
