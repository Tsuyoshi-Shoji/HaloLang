import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactGetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { isContactUuid } from '../domain/contact.js';

export type ContactGuidanceClaim =
  | { kind: 'claimed'; token: string }
  | { kind: 'send_accepted' | 'send_unknown' | 'not_sent' | 'conflict' };

export class DynamoContactGuidanceAttempt {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private readonly table: string, private readonly clock = Date.now) {
    if (!table.trim()) throw new Error('問い合わせ専用テーブルが必要です。');
  }

  async claim(caseNumber: string, actor: string, revision: string, expiresAt: number): Promise<ContactGuidanceClaim> {
    const now = Math.floor(this.clock() / 1000);
    if (!isContactUuid(caseNumber) || !isContactUuid(actor) || !isContactUuid(revision) ||
        !Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(expiresAt) || expiresAt <= now) {
      throw new Error('案内対象が不正です。');
    }
    const token = randomUUID();
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { ConditionCheck: {
            TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' },
            ConditionExpression: '#category = :category AND #status IN (:unconfirmed, :reviewed, :progress) AND revision = :revision AND purchaseDeletionState = :pending AND attribute_exists(matchedDeviceId) AND ttlAt = :ttl AND ttlAt > :now',
            ExpressionAttributeNames: { '#category': 'category', '#status': 'status' },
            ExpressionAttributeValues: {
              ':category': 'privacy_request', ':unconfirmed': 'unconfirmed', ':reviewed': 'reviewed',
              ':progress': 'in_progress', ':revision': revision, ':pending': 'pending_review', ':ttl': expiresAt, ':now': now,
            },
          } },
          { Put: {
            TableName: this.table,
            Item: {
              pk: `GUIDANCE#${caseNumber}`, sk: 'ATTEMPT', token, state: 'reserved', ttlAt: expiresAt,
              workQueue: 'CONTACT_GUIDANCE', workOrder: `${String(now).padStart(12, '0')}#${caseNumber}`,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { Put: {
            TableName: this.table,
            Item: { pk: `AUDIT#${caseNumber}`, sk: `${now}#${randomUUID()}`, actor, operation: 'prepare_guidance', createdAt: now, ttlAt: now + 90 * 86_400 },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
        ],
      }));
      return { kind: 'claimed', token };
    } catch (error) {
      if (error instanceof Error && error.name === 'TransactionCanceledException' &&
          'CancellationReasons' in error && Array.isArray(error.CancellationReasons) &&
          error.CancellationReasons.every((reason: { Code?: string }) =>
            !reason.Code || reason.Code === 'None' || reason.Code === 'ConditionalCheckFailed')) {
        const reasons = error.CancellationReasons;
        if (reasons[0]?.Code === 'ConditionalCheckFailed' || reasons[2]?.Code === 'ConditionalCheckFailed') {
          return { kind: 'conflict' };
        }
        if (reasons[1]?.Code === 'ConditionalCheckFailed') {
          try {
            return await this.existingClaim(caseNumber, revision, expiresAt);
          } catch {
            throw new Error('案内状態を確認できませんでした。');
          }
        }
      }
    }
    throw new Error('案内予定を記録できませんでした。');
  }

  private async existingClaim(caseNumber: string, revision: string, expiresAt: number): Promise<ContactGuidanceClaim> {
    const current = await this.client.send(new TransactGetCommand({
      TransactItems: [
        { Get: { TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' } } },
        { Get: { TableName: this.table, Key: { pk: `GUIDANCE#${caseNumber}`, sk: 'ATTEMPT' } } },
      ],
    }));
    const item = current.Responses?.[0]?.Item;
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('時刻が不正です。');
    if (!item || item.category !== 'privacy_request' ||
        !['unconfirmed', 'reviewed', 'in_progress'].includes(item.status) ||
        item.revision !== revision || item.purchaseDeletionState !== 'pending_review' ||
        typeof item.matchedDeviceId !== 'string' || !item.matchedDeviceId ||
        item.ttlAt !== expiresAt || now >= expiresAt) return { kind: 'conflict' };
    const attempt = current.Responses?.[1]?.Item;
    if (!attempt) return { kind: 'conflict' };
    if (attempt.pk !== `GUIDANCE#${caseNumber}` || attempt.sk !== 'ATTEMPT' ||
        attempt.ttlAt !== expiresAt || typeof attempt.token !== 'string' || !isContactUuid(attempt.token)) {
      throw new Error('案内状態が不正です。');
    }
    if (attempt.state === 'send_accepted') return { kind: 'send_accepted' };
    if (attempt.state === 'reserved' || attempt.state === 'send_unknown') return { kind: 'send_unknown' };
    if (attempt.state === 'not_sent') return { kind: 'not_sent' };
    throw new Error('案内状態が不正です。');
  }

  async finish(
    caseNumber: string, actor: string, token: string, state: 'send_accepted' | 'send_unknown' | 'not_sent',
  ): Promise<void> {
    const now = Math.floor(this.clock() / 1000);
    if (!isContactUuid(caseNumber) || !isContactUuid(actor) || !isContactUuid(token) ||
        !Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + 90 * 86_400)) {
      throw new Error('案内対象が不正です。');
    }
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.table, Key: { pk: `GUIDANCE#${caseNumber}`, sk: 'ATTEMPT' },
            UpdateExpression: 'SET #state = :state',
            ConditionExpression: '#state = :reserved AND #token = :token AND ttlAt > :now',
            ExpressionAttributeNames: { '#state': 'state' },
            ExpressionAttributeValues: { ':state': state, ':reserved': 'reserved', ':token': token, ':now': now },
          } },
          { Put: {
            TableName: this.table,
            Item: {
              pk: `AUDIT#${caseNumber}`, sk: `${now}#${randomUUID()}`, actor,
              operation: 'purchase_deletion_guidance', result: state, createdAt: now, ttlAt: now + 90 * 86_400,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
        ],
      }));
    } catch {
      throw new Error('案内結果と監査を記録できませんでした。');
    }
  }

  async summarizePage(cursor?: Record<string, unknown>): Promise<{
      reserved: number; sendUnknown: number; sendAccepted: number; notSent: number; expired: number; failed: number;
      cursor?: Record<string, unknown>;
    }> {
      const now = Math.floor(this.clock() / 1000);
      if (!Number.isSafeInteger(now) || now < 0) throw new Error('時刻が不正です。');
      let page;
      try {
        page = await this.client.send(new QueryCommand({
          TableName: this.table, IndexName: 'ContactQueue',
          KeyConditionExpression: 'workQueue = :queue',
          ExpressionAttributeValues: { ':queue': 'CONTACT_GUIDANCE' },
          Limit: 25, ...(cursor ? { ExclusiveStartKey: cursor } : {}),
        }));
      } catch {
        throw new Error('案内状況を取得できませんでした。');
      }
      let reserved = 0, sendUnknown = 0, sendAccepted = 0, notSent = 0, expired = 0, failed = 0;
      for (const key of page.Items ?? []) {
        if (typeof key.pk !== 'string' || !key.pk.startsWith('GUIDANCE#') ||
            !isContactUuid(key.pk.slice('GUIDANCE#'.length)) || key.sk !== 'ATTEMPT') {
          failed += 1;
          continue;
        }
        let item;
        try {
          item = (await this.client.send(new GetCommand({
            TableName: this.table, Key: { pk: key.pk, sk: 'ATTEMPT' }, ConsistentRead: true,
          }))).Item;
        } catch {
          failed += 1;
          continue;
        }
        if (!item || item.pk !== key.pk || item.sk !== 'ATTEMPT' ||
            typeof item.ttlAt !== 'number' || !Number.isSafeInteger(item.ttlAt) ||
            (item.state !== 'reserved' && item.state !== 'send_unknown' && item.state !== 'send_accepted' && item.state !== 'not_sent')) {
          failed += 1;
        } else if (item.ttlAt <= now) {
          expired += 1;
        } else if (item.state === 'reserved') {
          reserved += 1;
        } else if (item.state === 'send_unknown') {
          sendUnknown += 1;
        } else if (item.state === 'not_sent') {
          notSent += 1;
        } else {
          sendAccepted += 1;
        }
      }
      return { reserved, sendUnknown, sendAccepted, notSent, expired, failed, ...(page.LastEvaluatedKey ? { cursor: page.LastEvaluatedKey } : {}) };
  }
}
