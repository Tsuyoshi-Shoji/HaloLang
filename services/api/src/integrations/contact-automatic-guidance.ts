import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { isContactUuid } from '../domain/contact.js';
import { deliverContactGuidance, type ContactGuidanceDeliveryResult } from './contact-guidance-delivery.js';

const sevenDays = 7 * 86_400;
const thirtyDays = 30 * 86_400;

export class DynamoContactAutomaticGuidance {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(
    private readonly table: string,
    private readonly deliver: (caseNumber: string) => Promise<ContactGuidanceDeliveryResult>,
    private readonly clock = Date.now,
  ) {
    if (!table.trim()) throw new Error('問い合わせ専用テーブルが必要です。');
  }

  async processPage(cursor?: Record<string, unknown>): Promise<{
    notDue: number; accepted: number; notSent: number; unknown: number; conflicts: number;
    unresolved: number; failed: number; cursor?: Record<string, unknown>;
  }> {
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('時刻が不正です。');
    let page;
    try {
      page = await this.client.send(new QueryCommand({
        TableName: this.table, IndexName: 'ContactQueue',
        KeyConditionExpression: 'workQueue = :queue',
        ExpressionAttributeValues: { ':queue': 'CONTACT_CASE' },
        Limit: 25, ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
    } catch {
      throw new Error('案内対象を取得できませんでした。');
    }
    if (page.Items !== undefined && !Array.isArray(page.Items)) {
      throw new Error('案内対象のページが不正です。');
    }
    let notDue = 0, accepted = 0, notSent = 0, unknown = 0, conflicts = 0, unresolved = 0, failed = 0;
    for (const key of page.Items ?? []) {
      try {
        if (typeof key.pk !== 'string' || !key.pk.startsWith('CASE#') ||
            !isContactUuid(key.pk.slice(5)) || key.sk !== 'CASE') {
          failed += 1;
          continue;
        }
        const caseNumber = key.pk.slice(5);
        const result = await this.client.send(new GetCommand({
          TableName: this.table, Key: { pk: key.pk, sk: 'CASE' }, ConsistentRead: true,
        }));
        const item = result.Item;
        if (!item) { unresolved += 1; continue; }
        if (item.purchaseDeletionState === undefined) { notDue += 1; continue; }
        if (item.purchaseDeletionState !== 'pending_review' || item.category !== 'privacy_request' ||
            !['unconfirmed', 'reviewed', 'in_progress'].includes(item.status) ||
            typeof item.matchedDeviceId !== 'string' || !item.matchedDeviceId ||
            typeof item.createdAt !== 'number' || !Number.isSafeInteger(item.createdAt) ||
            typeof item.ttlAt !== 'number' || !Number.isSafeInteger(item.ttlAt) ||
            item.createdAt < 0 || item.ttlAt !== item.createdAt + thirtyDays) {
          failed += 1;
          continue;
        }
        if (now >= item.ttlAt) { unresolved += 1; continue; }
        if (now < item.ttlAt - sevenDays) { notDue += 1; continue; }
        const delivery = await this.deliver(caseNumber);
        if (delivery === 'send_accepted') accepted += 1;
        else if (delivery === 'not_sent') notSent += 1;
        else if (delivery === 'send_unknown') unknown += 1;
        else if (delivery === 'conflict') conflicts += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
    return { notDue, accepted, notSent, unknown, conflicts, unresolved, failed, ...(page.LastEvaluatedKey ? { cursor: page.LastEvaluatedKey } : {}) };
  }
}

export function createContactAutomaticGuidance(
  table: string,
  input: Omit<Parameters<typeof deliverContactGuidance>[0], 'caseNumber'>,
): DynamoContactAutomaticGuidance {
  return new DynamoContactAutomaticGuidance(
    table, (caseNumber) => deliverContactGuidance({ ...input, caseNumber }), input.clock,
  );
}
