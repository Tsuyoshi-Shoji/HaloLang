import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { contactCategories, isContactUuid, type ContactCategory } from '../domain/contact.js';

const daySeconds = 86_400;
const jst = 9 * 3600;

export interface ContactReminderCase {
  readonly caseNumber: string;
  readonly category: ContactCategory;
  readonly status: 'unconfirmed' | 'reviewed' | 'in_progress' | 'completed';
  readonly createdAt: number;
  readonly ttlAt: number;
  readonly revision: string;
  readonly reminderDay?: string;
}

export type ContactReminderResult = 'scheduled' | 'not_due' | 'unresolved';

// cursor には識別子が含まれるため、呼び出し側もログに出さない。
export interface ContactReminderPageResult {
  readonly scheduled: number;
  readonly notDue: number;
  readonly unresolved: number;
  readonly failed: number;
  readonly cursor?: Record<string, unknown>;
}

function isConditionalConflict(error: unknown): boolean {
  return error instanceof Error && error.name === 'TransactionCanceledException' &&
    'CancellationReasons' in error && Array.isArray(error.CancellationReasons) &&
    error.CancellationReasons.some((reason: { Code?: string }) => reason.Code === 'ConditionalCheckFailed') &&
    error.CancellationReasons.every((reason: { Code?: string }) =>
      !reason.Code || reason.Code === 'None' || reason.Code === 'ConditionalCheckFailed');
}

function parseCase(item: Record<string, unknown>, caseNumber: string): ContactReminderCase {
  const category = contactCategories.find((value) => value === item.category);
  const status = item.status;
  if (item.caseNumber !== caseNumber || !isContactUuid(caseNumber) ||
      !category || (status !== 'unconfirmed' && status !== 'reviewed' &&
        status !== 'in_progress' && status !== 'completed') ||
      typeof item.revision !== 'string' || !isContactUuid(item.revision) ||
      typeof item.createdAt !== 'number' || !Number.isSafeInteger(item.createdAt) || item.createdAt < 0 ||
      typeof item.ttlAt !== 'number' || !Number.isSafeInteger(item.ttlAt) || item.ttlAt <= item.createdAt ||
      (item.reminderDay !== undefined && (typeof item.reminderDay !== 'string' ||
        !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(item.reminderDay)))) {
    throw new Error('通知対象が不正です。');
  }
  return {
    caseNumber, category, status, revision: item.revision, createdAt: item.createdAt,
    ttlAt: item.ttlAt, ...(item.reminderDay === undefined ? {} : { reminderDay: item.reminderDay }),
  };
}

function dayIndex(seconds: number): number {
  return Math.floor((seconds + jst) / daySeconds);
}

function dateFor(index: number): string {
  return new Date(index * daySeconds * 1000).toISOString().slice(0, 10);
}

export function contactReminderDue(
  item: ContactReminderCase,
  now: number,
  isHoliday: (date: string) => boolean,
): boolean {
  const start = dayIndex(item.createdAt);
  const today = dayIndex(now);
  if (item.status === 'completed' || now >= item.ttlAt || today < start ||
      today - start > 30 || item.reminderDay === dateFor(today)) return false;
  let businessDays = 0;
  for (let day = start + 1; day <= today; day += 1) {
    const weekday = new Date(day * daySeconds * 1000).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !isHoliday(dateFor(day))) businessDays += 1;
  }
  return today - start + 1 >= 7 || businessDays >= 3 || (item.status === 'unconfirmed' && businessDays >= 1);
}

export class DynamoContactReminder {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(
    private readonly table: string,
    private readonly isHoliday: (date: string) => boolean,
    private readonly clock = Date.now,
    private readonly index = 'ContactQueue',
  ) {}

  async schedulePage(cursor?: Record<string, unknown>): Promise<ContactReminderPageResult> {
    let page;
    try {
      page = await this.client.send(new QueryCommand({
        TableName: this.table, IndexName: this.index,
        KeyConditionExpression: 'workQueue = :queue',
        ExpressionAttributeValues: { ':queue': 'CONTACT_CASE' },
        Limit: 25, ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
    } catch {
      throw new Error('通知対象を取得できませんでした。');
    }
    let scheduled = 0;
    let notDue = 0;
    let unresolved = 0;
    let failed = 0;
    for (const key of page.Items ?? []) {
      try {
        const match = typeof key.pk === 'string' ? /^CASE#([0-9a-f-]{36})$/i.exec(key.pk) : null;
        if (!match?.[1] || !isContactUuid(match[1]) || key.sk !== 'CASE') throw new Error('通知対象が不正です。');
        const current = await this.client.send(new GetCommand({
          TableName: this.table, Key: { pk: key.pk, sk: 'CASE' }, ConsistentRead: true,
        }));
        if (!current.Item) {
          unresolved += 1;
          continue;
        }
        const result = await this.schedule(parseCase(current.Item, match[1]));
        if (result === 'scheduled') scheduled += 1;
        if (result === 'not_due') notDue += 1;
        if (result === 'unresolved') unresolved += 1;
      } catch {
        failed += 1;
      }
    }
    return { scheduled, notDue, unresolved, failed, ...(page.LastEvaluatedKey ? { cursor: page.LastEvaluatedKey } : {}) };
  }

  async schedule(item: ContactReminderCase): Promise<ContactReminderResult> {
    try {
      return await this.scheduleOne(item);
    } catch {
      throw new Error('通知予定を処理できませんでした。');
    }
  }

  private currentTime(): number {
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('時刻が不正です。');
    return now;
  }

  private async scheduleOne(input: ContactReminderCase): Promise<ContactReminderResult> {
    let item = parseCase({ ...input }, input.caseNumber);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const now = this.currentTime();
      if (item.createdAt > now) throw new Error('通知対象が不正です。');
      if (!contactReminderDue(item, now, this.isHoliday)) return 'not_due';
      const day = dateFor(dayIndex(now));
      try {
        await this.client.send(new TransactWriteCommand({
          TransactItems: [
            { Update: {
              TableName: this.table, Key: { pk: `CASE#${item.caseNumber}`, sk: 'CASE' },
              UpdateExpression: 'SET reminderDay = :day',
              ConditionExpression: 'revision = :revision AND ttlAt = :ttl AND ttlAt > :now AND #status <> :completed AND (attribute_not_exists(reminderDay) OR reminderDay <> :day)',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':revision': item.revision, ':ttl': item.ttlAt, ':now': now, ':day': day, ':completed': 'completed',
              },
            } },
            { Put: {
              TableName: this.table,
              Item: {
                pk: `NOTICE#${item.caseNumber}`, sk: `REMINDER#${day}`, caseNumber: item.caseNumber,
                category: item.category, createdAt: now, ttlAt: item.ttlAt,
                workQueue: 'CONTACT_NOTICE', workOrder: `${String(now).padStart(12, '0')}#${item.caseNumber}#${day}`,
              },
              ConditionExpression: 'attribute_not_exists(pk)',
            } },
          ],
        }));
        return 'scheduled';
      } catch (error) {
        if (!isConditionalConflict(error)) throw error;
        const current = await this.client.send(new GetCommand({
          TableName: this.table, Key: { pk: `CASE#${item.caseNumber}`, sk: 'CASE' }, ConsistentRead: true,
        }));
        if (!current.Item) return 'unresolved';
        item = parseCase(current.Item, item.caseNumber);
      }
    }
    const now = this.currentTime();
    if (item.createdAt > now) throw new Error('通知対象が不正です。');
    return contactReminderDue(item, now, this.isHoliday) ? 'unresolved' : 'not_due';
  }
}
