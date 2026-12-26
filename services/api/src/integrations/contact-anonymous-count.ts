import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';

const daySeconds = 86_400;
const retentionDays = 90;
const dailyKey = 'CONTACT_DAILY';
const dailyPrefix = 'UNFINISHED#';

function dayLabel(day: number): string {
  const date = new Date(day * daySeconds * 1000);
  if (!Number.isSafeInteger(day) || Number.isNaN(date.getTime()) || day < 0 || day > 2_932_896) {
    throw new Error('集計期限が不正です。');
  }
  return date.toISOString().slice(0, 10);
}

export function incrementDailyUnfinishedContactCount(table: string, ttlAt: number) {
  if (!Number.isSafeInteger(ttlAt) || ttlAt < 0) throw new Error('集計期限が不正です。');
  const day = Math.floor(ttlAt / daySeconds);
  const expiresAt = (day + 1 + retentionDays) * daySeconds;
  const label = dayLabel(day);
  return {
    Update: {
      TableName: table,
      Key: { pk: dailyKey, sk: `${dailyPrefix}${label}` },
      UpdateExpression: 'SET ttlAt = if_not_exists(ttlAt, :ttl) ADD #count :one',
      ConditionExpression: '(attribute_not_exists(ttlAt) OR ttlAt = :ttl) AND (attribute_not_exists(#count) OR (#count >= :zero AND #count < :max))',
      ExpressionAttributeNames: { '#count': 'count' },
      ExpressionAttributeValues: { ':ttl': expiresAt, ':one': 1, ':zero': 0, ':max': Number.MAX_SAFE_INTEGER },
    },
  };
}

export function isContactDailyBucket(pk: string, sk: string): boolean {
  if (pk !== dailyKey || !/^UNFINISHED#\d{4}-\d{2}-\d{2}$/.test(sk)) return false;
  const label = sk.slice(dailyPrefix.length);
  const day = Date.parse(`${label}T00:00:00.000Z`) / (daySeconds * 1000);
  return Number.isSafeInteger(day) && day >= 0 && dayLabel(day) === label;
}

export function contactDailyBucketExpiresAt(pk: string, sk: string): number {
  if (!isContactDailyBucket(pk, sk)) throw new Error('日次集計が不正です。');
  const day = Date.parse(`${sk.slice(dailyPrefix.length)}T00:00:00.000Z`) / (daySeconds * 1000);
  return (day + 1 + retentionDays) * daySeconds;
}

export class DynamoContactDailyUnfinishedCount {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private readonly table: string, private readonly clock = Date.now) {
    if (!table.trim()) throw new Error('問い合わせ専用テーブルが必要です。');
  }

  async read(): Promise<{
    observed: number;
    meaning: 'cumulative_at_deadline_last_90_days';
    coverage: 'not_guaranteed';
  }> {
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < retentionDays * daySeconds) throw new Error('時刻が不正です。');
    const currentDay = Math.floor(now / daySeconds);
    const start = `${dailyPrefix}${dayLabel(currentDay - retentionDays)}`;
    const end = `${dailyPrefix}${dayLabel(currentDay - 1)}`;
    let cursor: Record<string, unknown> | undefined;
    let previousKey: string | undefined;
    let observed = 0;
    do {
      const pageStartKey = previousKey;
      const result = await this.client.send(new QueryCommand({
        TableName: this.table,
        ConsistentRead: true,
        KeyConditionExpression: 'pk = :pk AND sk BETWEEN :start AND :end',
        ExpressionAttributeValues: { ':pk': dailyKey, ':start': start, ':end': end },
        ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
      for (const item of result.Items ?? []) {
        const label = typeof item.sk === 'string' ? item.sk.slice(dailyPrefix.length) : '';
        const day = Math.floor(Date.parse(`${label}T00:00:00.000Z`) / (daySeconds * 1000));
        if (item.pk !== dailyKey || !isContactDailyBucket(item.pk, item.sk) ||
            item.sk < start || item.sk > end || !Number.isSafeInteger(day) || dayLabel(day) !== label ||
            (previousKey !== undefined && item.sk <= previousKey) ||
            item.ttlAt !== contactDailyBucketExpiresAt(item.pk, item.sk) ||
            !Number.isSafeInteger(item.count) || item.count < 0 ||
            !Number.isSafeInteger(observed + item.count)) throw new Error('日次集計が不正です。');
        if (item.ttlAt > now) observed += item.count;
        previousKey = item.sk;
      }
      cursor = result.LastEvaluatedKey;
      if (cursor && !Array.isArray(cursor) && Object.keys(cursor).length === 0) cursor = undefined;
      if (cursor !== undefined) {
        if (cursor === null || typeof cursor !== 'object' || Array.isArray(cursor) ||
            typeof cursor.pk !== 'string' || typeof cursor.sk !== 'string' ||
            !isContactDailyBucket(cursor.pk, cursor.sk) || cursor.sk < start || cursor.sk > end ||
            (previousKey !== undefined && cursor.sk < previousKey) ||
            (pageStartKey !== undefined && cursor.sk <= pageStartKey)) {
          throw new Error('日次集計が不正です。');
        }
        previousKey = cursor.sk;
      }
    } while (cursor);
    return { observed, meaning: 'cumulative_at_deadline_last_90_days', coverage: 'not_guaranteed' };
  }
}

export function incrementUnfinishedContactCount(table: string) {
  return {
    Update: {
      TableName: table,
      Key: { pk: 'CONTACT_METRICS', sk: 'UNFINISHED' },
      UpdateExpression: 'ADD #count :one',
      ExpressionAttributeNames: { '#count': 'count' },
      ExpressionAttributeValues: { ':one': 1 },
    },
  };
}

export function markEarlyUnfinishedDeletion(table: string) {
  return {
    Update: {
      TableName: table,
      Key: { pk: 'CONTACT_METRICS', sk: 'UNFINISHED' },
      UpdateExpression: 'SET earlyDeletion = :yes',
      ExpressionAttributeValues: { ':yes': true },
    },
  };
}

export class DynamoContactUnfinishedCount {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private readonly table: string) {
    if (!table.trim()) throw new Error('問い合わせ専用テーブルが必要です。');
  }

  async read(): Promise<{
    observed: number; meaning: 'cumulative_at_removal'; coverage: 'not_guaranteed'; earlyDeletion: boolean;
  }> {
    const result = await this.client.send(new GetCommand({
      TableName: this.table, Key: { pk: 'CONTACT_METRICS', sk: 'UNFINISHED' }, ConsistentRead: true,
    }));
    if (!result.Item) return { observed: 0, meaning: 'cumulative_at_removal', coverage: 'not_guaranteed', earlyDeletion: false };
    const count: unknown = result.Item.count === undefined ? 0 : result.Item.count;
    if (result.Item.earlyDeletion !== undefined && result.Item.earlyDeletion !== true) {
      throw new Error('未完件数が不正です。');
    }
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw new Error('未完件数が不正です。');
    }
    return {
      observed: count, meaning: 'cumulative_at_removal', coverage: 'not_guaranteed',
      earlyDeletion: result.Item.earlyDeletion === true,
    };
  }
}
