import { createHash, randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { errors } from '../domain/api-error.js';

export type ReportReason = 'harmful' | 'sexual' | 'hate' | 'other';

export interface UserOperationsRepository {
  /** 濫用対策で利用停止した匿名端末か。 */
  isBlocked(subject: string): Promise<boolean>;
  report(subject: string, requestId: string, reason: ReportReason): Promise<void>;
}

const reportQueue = 'AI_REPORTS';
const nowSeconds = () => Math.floor(Date.now() / 1000);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const workOrder = (seconds: number, id: string) => `${String(seconds).padStart(12, '0')}#${id}`;
/** 利用停止した匿名端末の記録。端末 ID はハッシュ化して保存する。 */
export const guardKey = (subject: string) => ({ pk: `BLOCKED_DEVICE#${digest(subject)}`, sk: 'DEVICE' });
export const reportableResponseKey = (owner: string, requestId: string) => ({
  pk: `OWNER#${owner}`,
  sk: `RESPONSE#${requestId.toLowerCase()}`,
});

function isConditionalFailure(error: unknown): boolean {
  return error instanceof Error && error.name === 'TransactionCanceledException';
}

export class DynamoUserOperations implements UserOperationsRepository {
  constructor(
    private readonly tableName: string,
    private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  ) {}

  private async get(key: { pk: string; sk: string }) {
    const result = await this.client.send(new GetCommand({
      TableName: this.tableName,
      Key: key,
      ConsistentRead: true,
    }));
    return result.Item;
  }

  async isBlocked(subject: string): Promise<boolean> {
    return (await this.get(guardKey(subject))) !== undefined;
  }
  async report(subject: string, requestId: string, reason: ReportReason): Promise<void> {
    const marker = reportableResponseKey(`device:${subject}`, requestId);
    const key = { pk: marker.pk, sk: `REPORT#${requestId.toLowerCase()}` };
    const now = nowSeconds();
    const reportId = randomUUID();
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { ConditionCheck: {
            TableName: this.tableName, Key: guardKey(subject),
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { ConditionCheck: {
            TableName: this.tableName, Key: marker,
            ConditionExpression: 'ttlAt > :now',
            ExpressionAttributeValues: { ':now': now },
          } },
          { Put: {
            TableName: this.tableName,
            Item: {
              ...key, reportId, requestId: requestId.toLowerCase(), reason,
              createdAt: now, ttlAt: now + 30 * 86_400,
              workQueue: reportQueue, workOrder: workOrder(now, reportId),
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
        ],
      }));
    } catch (error) {
      if (!isConditionalFailure(error)) throw error;
      if (await this.isBlocked(subject)) throw errors.notAvailable();
      const existing = await this.get(key);
      if (existing && typeof existing.ttlAt === 'number' && existing.ttlAt > now) return;
      const evidence = await this.get(marker);
      if (!evidence || typeof evidence.ttlAt !== 'number' || evidence.ttlAt <= now) {
        throw errors.notFound();
      }
      throw error;
    }
  }
}
