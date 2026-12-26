import { createHash, randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { ContactStore } from '../handlers/contact-api.js';

type Submit = Parameters<ContactStore['submit']>[0];
type Issue = Parameters<ContactStore['issue']>[0];
type Confirm = Parameters<ContactStore['confirm']>[0];

function isConditional(error: unknown, index: number): boolean {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException' ||
      !('CancellationReasons' in error) || !Array.isArray(error.CancellationReasons)) return false;
  return error.CancellationReasons[index]?.Code === 'ConditionalCheckFailed' &&
    error.CancellationReasons.every((reason: { Code?: string }) =>
      reason?.Code === undefined || reason.Code === 'None' || reason.Code === 'ConditionalCheckFailed');
}

export class DynamoContactStore implements ContactStore {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private readonly table: string) {}

  private async receipt(key: string, now: number): Promise<Record<string, unknown> | undefined> {
    const result = await this.client.send(new GetCommand({
      TableName: this.table, Key: { pk: `IDEM#${key}`, sk: 'RESULT' }, ConsistentRead: true,
    }));
    return typeof result.Item?.ttlAt === 'number' && result.Item.ttlAt > now ? result.Item : undefined;
  }

  async submit(input: Submit): ReturnType<ContactStore['submit']> {
    const existing = await this.receipt(input.key, input.now);
    if (existing) return existing.fingerprint === input.fingerprint && typeof existing.caseNumber === 'string'
      ? { kind: 'accepted', caseNumber: existing.caseNumber } : { kind: 'conflict' };
    const expiresAt = input.now + 30 * 86_400;
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Put: {
            TableName: this.table,
            Item: {
              pk: `CASE#${input.caseNumber}`, sk: 'CASE', caseNumber: input.caseNumber,
              category: input.category, encrypted: input.encrypted, codeHash: input.codeHash,
              status: 'unconfirmed', createdAt: input.now, ttlAt: expiresAt,
              revision: randomUUID(), workQueue: 'CONTACT_CASE',
              workOrder: `${String(input.now).padStart(12, '0')}#${input.caseNumber}`,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { Put: {
            TableName: this.table,
            Item: {
              pk: `IDEM#${input.key}`, sk: 'RESULT', fingerprint: input.fingerprint,
              caseNumber: input.caseNumber, ttlAt: input.now + 86_400,
            },
            ConditionExpression: 'attribute_not_exists(pk) OR ttlAt <= :now',
            ExpressionAttributeValues: { ':now': input.now },
          } },
          { Put: {
            TableName: this.table,
            Item: {
              pk: `NOTICE#${input.caseNumber}`, sk: 'PENDING', caseNumber: input.caseNumber,
              category: input.category, createdAt: input.now, ttlAt: expiresAt,
              workQueue: 'CONTACT_NOTICE', workOrder: `${String(input.now).padStart(12, '0')}#${input.caseNumber}`,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
        ],
      }));
      return { kind: 'accepted', caseNumber: input.caseNumber };
    } catch (error) {
      const result = await this.receipt(input.key, input.now);
      if (result) return result.fingerprint === input.fingerprint && typeof result.caseNumber === 'string'
        ? { kind: 'accepted', caseNumber: result.caseNumber } : { kind: 'conflict' };
      throw error;
    }
  }

  async issue(input: Issue): Promise<boolean> {
    const deviceHash = createHash('sha256').update(input.deviceId).digest('hex');
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.table,
            Key: { pk: `ISSUANCE#${deviceHash}`, sk: input.day },
            UpdateExpression: 'SET ttlAt = :ttl ADD #count :one',
            ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
            ExpressionAttributeNames: { '#count': 'count' },
            ExpressionAttributeValues: { ':ttl': input.expiresAt, ':one': 1, ':limit': 3 },
          } },
          { Put: {
            TableName: this.table,
            Item: {
              pk: `CODE#${input.codeHash}`, sk: 'CODE', deviceId: input.deviceId,
              used: false, createdAt: input.now, ttlAt: input.expiresAt,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
        ],
      }));
      return true;
    } catch (error) {
      if (isConditional(error, 0)) return false;
      throw error;
    }
  }

  async confirm(input: Confirm): Promise<'confirmed' | 'conflict' | 'invalid'> {
    const existing = await this.receipt(input.key, input.now);
    if (existing) return existing.fingerprint === input.fingerprint ? 'confirmed' : 'conflict';
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.table,
            Key: { pk: `CODE#${input.codeHash}`, sk: 'CODE' },
            UpdateExpression: 'SET #used = :yes',
            ConditionExpression: '#device = :device AND #used = :no AND ttlAt > :now',
            ExpressionAttributeNames: { '#device': 'deviceId', '#used': 'used' },
            ExpressionAttributeValues: { ':device': input.deviceId, ':yes': true, ':no': false, ':now': input.now },
          } },
          { Update: {
            TableName: this.table,
            Key: { pk: `CASE#${input.caseNumber}`, sk: 'CASE' },
            UpdateExpression: 'SET matchedDeviceId = :device, matchedAt = :now',
            ConditionExpression: '#category = :category AND #status IN (:unconfirmed, :reviewed, :inProgress) AND codeHash = :hash AND ttlAt > :now AND attribute_not_exists(matchedDeviceId)',
            ExpressionAttributeNames: { '#category': 'category', '#status': 'status' },
            ExpressionAttributeValues: {
              ':device': input.deviceId, ':now': input.now, ':category': 'privacy_request', ':hash': input.codeHash,
              ':unconfirmed': 'unconfirmed', ':reviewed': 'reviewed', ':inProgress': 'in_progress',
            },
          } },
          { Put: {
            TableName: this.table,
            Item: {
              pk: `IDEM#${input.key}`, sk: 'RESULT',
              fingerprint: input.fingerprint, ttlAt: input.now + 86_400,
            },
            ConditionExpression: 'attribute_not_exists(pk) OR ttlAt <= :now',
            ExpressionAttributeValues: { ':now': input.now },
          } },
        ],
      }));
      return 'confirmed';
    } catch (error) {
      const result = await this.receipt(input.key, input.now);
      if (result) return result.fingerprint === input.fingerprint ? 'confirmed' : 'conflict';
      if (isConditional(error, 0) || isConditional(error, 1)) return 'invalid';
      throw error;
    }
  }
}
