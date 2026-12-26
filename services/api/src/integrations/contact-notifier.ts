import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { contactCategories, isContactUuid, type ContactCategory } from '../domain/contact.js';

export interface ContactNotificationSender {
  send(notice: { caseNumber: string; category: ContactCategory }): Promise<void>;
}

// 送信先が受理していないことを確認できた場合に限り、送信側が使う。
export class ContactNotificationNotSentError extends Error {}

export type ContactNotificationResult = 'settled' | 'pending' | 'exhausted';
// 呼び出し側は全ページの件数を集計して監視し、cursor をログに出さない。
export interface ContactNotificationPageResult {
  readonly pending: number;
  readonly exhausted: number;
  readonly failed: number;
  readonly cursor?: Record<string, unknown>;
}

function conditionalFailure(error: unknown): boolean {
  return error instanceof Error && error.name === 'TransactionCanceledException' &&
    'CancellationReasons' in error && Array.isArray(error.CancellationReasons) &&
    error.CancellationReasons.some((reason: { Code?: string }) => reason.Code === 'ConditionalCheckFailed') &&
    error.CancellationReasons.every((reason: { Code?: string }) => !reason.Code || reason.Code === 'None' || reason.Code === 'ConditionalCheckFailed');
}

export class DynamoContactNotifier {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(
    private readonly table: string,
    private readonly sender: ContactNotificationSender,
    private readonly clock = Date.now,
    private readonly index = 'ContactQueue',
  ) {}

  async sendPage(cursor?: Record<string, unknown>): Promise<ContactNotificationPageResult> {
    let page;
    try {
      page = await this.client.send(new QueryCommand({
        TableName: this.table, IndexName: this.index,
        KeyConditionExpression: 'workQueue = :queue',
        ExpressionAttributeValues: { ':queue': 'CONTACT_NOTICE' },
        Limit: 25, ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
    } catch {
      throw new Error('通知一覧を取得できませんでした。');
    }
    let pending = 0;
    let exhausted = 0;
    let failed = 0;
    for (const item of page.Items ?? []) {
      if (typeof item.pk !== 'string' || typeof item.sk !== 'string') {
        failed += 1;
        continue;
      }
      const match = /^NOTICE#([0-9a-f-]{36})$/i.exec(item.pk);
      const reminder = /^REMINDER#([0-9]{4}-[0-9]{2}-[0-9]{2})$/.exec(item.sk);
      if (!match?.[1] || !isContactUuid(match[1]) || (item.sk !== 'PENDING' && !reminder?.[1])) {
        failed += 1;
        continue;
      }
      try {
        const result = await this.send(match[1], reminder?.[1]);
        if (result === 'pending') pending += 1;
        if (result === 'exhausted') exhausted += 1;
      } catch {
        failed += 1;
      }
    }
    return { pending, exhausted, failed, ...(page.LastEvaluatedKey ? { cursor: page.LastEvaluatedKey } : {}) };
  }

  async send(caseNumber: string, reminderDay?: string): Promise<ContactNotificationResult> {
    try {
      return await this.sendOne(caseNumber, reminderDay);
    } catch {
      throw new Error('通知を送信できませんでした。');
    }
  }

  private async sendOne(caseNumber: string, reminderDay?: string): Promise<ContactNotificationResult> {
    if (!isContactUuid(caseNumber)) throw new Error('受付番号が不正です。');
    if (reminderDay && !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(reminderDay)) throw new Error('通知日が不正です。');
    const key = { pk: `NOTICE#${caseNumber}`, sk: reminderDay ? `REMINDER#${reminderDay}` : 'PENDING' };
    const caseKey = { pk: `CASE#${caseNumber}`, sk: 'CASE' };
    const result = await this.client.send(new GetCommand({ TableName: this.table, Key: key, ConsistentRead: true }));
    const item = result.Item;
    if (!item) return 'settled';
    const category = contactCategories.find((value) => value === item.category);
    if (item.caseNumber !== caseNumber || !category || !Number.isSafeInteger(item.ttlAt) ||
        (item.deliveryState !== undefined && item.deliveryState !== 'sending' && item.deliveryState !== 'sent')) {
      throw new Error('通知項目が不正です。');
    }
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + 300)) throw new Error('時刻が不正です。');
    if (item.ttlAt <= now) {
      try {
        await this.client.send(new DeleteCommand({
          TableName: this.table, Key: key, ConditionExpression: 'ttlAt = :ttl AND ttlAt <= :now',
          ExpressionAttributeValues: { ':ttl': item.ttlAt, ':now': now },
        }));
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'ConditionalCheckFailedException') throw error;
        return 'pending';
      }
      return 'settled';
    }
    if (item.deliveryState === 'sent') {
      return await this.deleteSent(key, item.deliveryToken) ? 'settled' : 'pending';
    }

    let attempts = 0;
    if (item.deliveryState === 'sending') {
      // 旧形式の送信中記録は試行回数が不明なため自動再送しない。
      if (item.deliveryAttempts === undefined && item.nextAttemptAt === undefined) return 'pending';
      if (!Number.isSafeInteger(item.deliveryAttempts) || item.deliveryAttempts < 1 ||
          item.deliveryAttempts > 4 || !Number.isSafeInteger(item.nextAttemptAt) ||
          typeof item.deliveryToken !== 'string' || !isContactUuid(item.deliveryToken)) {
        throw new Error('通知項目が不正です。');
      }
      attempts = item.deliveryAttempts;
      if (attempts === 4) return 'exhausted';
      if (item.nextAttemptAt > now) return 'pending';
    }

    const token = randomUUID();
    const nextAttemptAt = now + 300;
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { ConditionCheck: {
            TableName: this.table, Key: caseKey,
            ConditionExpression: `caseNumber = :caseNumber AND #category = :category AND ttlAt > :now${reminderDay ? ' AND #status <> :completed' : ''}`,
            ExpressionAttributeNames: { '#category': 'category', ...(reminderDay ? { '#status': 'status' } : {}) },
            ExpressionAttributeValues: {
              ':caseNumber': caseNumber, ':category': category, ':now': now,
              ...(reminderDay ? { ':completed': 'completed' } : {}),
            },
          } },
          { Update: {
            TableName: this.table, Key: key,
            UpdateExpression: 'SET deliveryState = :sending, deliveryToken = :token, deliveryAttempts = :attempts, nextAttemptAt = :next',
            ConditionExpression: `caseNumber = :caseNumber AND #category = :category AND ttlAt = :ttl AND ttlAt > :now AND ${
              attempts === 0
                ? 'attribute_not_exists(deliveryState) AND attribute_not_exists(deliveryAttempts) AND attribute_not_exists(nextAttemptAt)'
                : 'deliveryState = :sending AND deliveryToken = :previousToken AND deliveryAttempts = :previousAttempts AND nextAttemptAt = :previousNext AND nextAttemptAt <= :now'
            }`,
            ExpressionAttributeNames: { '#category': 'category' },
            ExpressionAttributeValues: {
              ':caseNumber': caseNumber, ':category': category, ':ttl': item.ttlAt, ':now': now,
              ':sending': 'sending', ':token': token, ':attempts': attempts + 1, ':next': nextAttemptAt,
              ...(attempts ? {
                ':previousToken': item.deliveryToken, ':previousAttempts': attempts, ':previousNext': item.nextAttemptAt,
              } : {}),
            },
          } },
        ],
      }));
    } catch (error) {
      if (conditionalFailure(error)) return 'pending';
      throw error;
    }

    // ケースの完了・削除や期限経過を送信直前にも確認する。
    const currentNotice = await this.client.send(new GetCommand({ TableName: this.table, Key: key, ConsistentRead: true }));
    const currentCase = await this.client.send(new GetCommand({ TableName: this.table, Key: caseKey, ConsistentRead: true }));
    const beforeSend = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(beforeSend) || beforeSend < 0) throw new Error('時刻が不正です。');
    if (currentNotice.Item?.deliveryState !== 'sending' || currentNotice.Item.deliveryToken !== token ||
        currentNotice.Item.deliveryAttempts !== attempts + 1 || currentNotice.Item.nextAttemptAt !== nextAttemptAt) return 'pending';
    if (item.ttlAt <= beforeSend || currentCase.Item?.caseNumber !== caseNumber ||
        currentCase.Item.category !== category || typeof currentCase.Item.ttlAt !== 'number' ||
        currentCase.Item.ttlAt <= beforeSend || (reminderDay && currentCase.Item.status === 'completed')) {
      return await this.deleteOwned(key, token, 'sending') ? 'settled' : 'pending';
    }
    if (beforeSend >= nextAttemptAt) return 'pending';
    await this.sender.send({ caseNumber, category });
    await this.client.send(new UpdateCommand({
      TableName: this.table, Key: key, UpdateExpression: 'SET deliveryState = :sent',
      ConditionExpression: 'deliveryState = :sending AND deliveryToken = :token',
      ExpressionAttributeValues: { ':sending': 'sending', ':sent': 'sent', ':token': token },
    }));
    return await this.deleteSent(key, token) ? 'settled' : 'pending';
  }

  private async deleteSent(key: { pk: string; sk: string }, token: unknown): Promise<boolean> {
    if (typeof token !== 'string' || !isContactUuid(token)) throw new Error('通知項目が不正です。');
    return this.deleteOwned(key, token, 'sent');
  }

  private async deleteOwned(key: { pk: string; sk: string }, token: string, state: 'sending' | 'sent'): Promise<boolean> {
    try {
      await this.client.send(new DeleteCommand({
        TableName: this.table, Key: key, ConditionExpression: 'deliveryState = :state AND deliveryToken = :token',
        ExpressionAttributeValues: { ':state': state, ':token': token },
      }));
      return true;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'ConditionalCheckFailedException') throw error;
      return false;
    }
  }
}
