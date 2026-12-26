import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { isContactUuid } from '../domain/contact.js';

export interface ContactDeviceDisclosure {
  disclose(caseNumber: string, actor: string): Promise<{
    device: { platform: 'ios' | 'android' | 'local'; lastSeenAt: number } | null;
  }>;
}

export class DynamoContactDeviceDisclosure implements ContactDeviceDisclosure {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(
    private readonly contactsTable: string,
    private readonly devicesTable: string,
    private readonly clock = Date.now,
  ) {
    if (!contactsTable.trim() || !devicesTable.trim() || contactsTable === devicesTable) {
      throw new Error('問い合わせ・端末の専用テーブルが必要です。');
    }
  }

  async disclose(caseNumber: string, actor: string): ReturnType<ContactDeviceDisclosure['disclose']> {
    if (!isContactUuid(caseNumber) || !actor) throw new Error('照合対象が不正です。');
    const startedAt = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(startedAt) || startedAt < 0) throw new Error('時刻が不正です。');
    const caseKey = { pk: `CASE#${caseNumber}`, sk: 'CASE' };
    const current = await this.client.send(new GetCommand({
      TableName: this.contactsTable, Key: caseKey, ConsistentRead: true,
    }));
    const item = current.Item;
    if (!item || item.category !== 'privacy_request' ||
        !['unconfirmed', 'reviewed', 'in_progress'].includes(item.status) ||
        typeof item.ttlAt !== 'number' || !Number.isSafeInteger(item.ttlAt) || item.ttlAt <= startedAt ||
        typeof item.matchedDeviceId !== 'string' || !item.matchedDeviceId ||
        typeof item.codeHash !== 'string' || !/^[0-9a-f]{64}$/.test(item.codeHash)) {
      throw new Error('照合済みの請求を確認できません。');
    }
    const deviceKey = { pk: `DEVICE#${item.matchedDeviceId}`, sk: 'DEVICE' };
    const device = await this.client.send(new GetCommand({
      TableName: this.devicesTable,
      Key: deviceKey,
      ConsistentRead: true,
      ProjectionExpression: '#platform, lastSeenAt, ttlAt',
      ExpressionAttributeNames: { '#platform': 'platform' },
    }));
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < startedAt) throw new Error('時刻が不正です。');
    if (item.ttlAt <= now) throw new Error('照合済みの請求を確認できません。');
    const record = device.Item;
    let disclosed: { platform: 'ios' | 'android' | 'local'; lastSeenAt: number } | null = null;
    if (record) {
      if (typeof record.ttlAt !== 'number' || !Number.isSafeInteger(record.ttlAt)) {
        throw new Error('端末記録が不正です。');
      }
      if (record.ttlAt > now) {
        if ((record.platform !== 'ios' && record.platform !== 'android' && record.platform !== 'local') ||
            typeof record.lastSeenAt !== 'number' || !Number.isSafeInteger(record.lastSeenAt)) {
          throw new Error('端末記録が不正です。');
        }
        disclosed = { platform: record.platform, lastSeenAt: record.lastSeenAt };
      }
    }
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { ConditionCheck: {
          TableName: this.contactsTable, Key: caseKey,
          ConditionExpression: '#category = :category AND #status IN (:unconfirmed, :reviewed, :inProgress) AND matchedDeviceId = :device AND codeHash = :hash AND ttlAt > :now',
          ExpressionAttributeNames: { '#category': 'category', '#status': 'status' },
          ExpressionAttributeValues: {
            ':category': 'privacy_request', ':unconfirmed': 'unconfirmed', ':reviewed': 'reviewed',
            ':inProgress': 'in_progress', ':device': item.matchedDeviceId, ':hash': item.codeHash, ':now': now,
          },
        } },
        { Put: {
          TableName: this.contactsTable,
          Item: {
            pk: `AUDIT#${caseNumber}`, sk: `${now}#${randomUUID()}`, actor,
            operation: 'disclose_device', createdAt: now, ttlAt: now + 90 * 86_400,
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        } },
        { ConditionCheck: {
          TableName: this.devicesTable, Key: deviceKey,
          ...(record
            ? disclosed
              ? {
                ConditionExpression: 'ttlAt = :ttl AND #platform = :platform AND lastSeenAt = :lastSeenAt',
                ExpressionAttributeNames: { '#platform': 'platform' },
                ExpressionAttributeValues: {
                  ':ttl': record.ttlAt, ':platform': disclosed.platform, ':lastSeenAt': disclosed.lastSeenAt,
                },
              }
              : { ConditionExpression: 'ttlAt = :ttl', ExpressionAttributeValues: { ':ttl': record.ttlAt } }
            : { ConditionExpression: 'attribute_not_exists(pk)' }),
        } },
      ],
    }));
    return { device: disclosed };
  }
}
