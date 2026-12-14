import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { LearningLanguage } from '../domain/chat-request.js';
import { feedbackHints } from '../domain/feedback.js';

type FeedbackHint = (typeof feedbackHints)[number];

const LEARNING_RECORD_RETENTION_SECONDS = 365 * 86_400;
const learningLanguages = new Set<LearningLanguage>(['ja', 'en', 'zh-Hans', 'ko']);

// 学習記録は ID と回数だけを保持し、会話本文は保存しない。
export interface LearningRecord {
  readonly learningLanguage: LearningLanguage;
  readonly occupation: string;
  readonly practicedSceneIds: readonly string[];
  readonly usedVocabularyIds: readonly string[];
  readonly presentedVocabularyIds: readonly string[];
  readonly hintCounts: Readonly<Partial<Record<FeedbackHint, number>>>;
  readonly lastUsedAt: number;
}

export interface LearningRecordUpdate {
  readonly sceneId?: string;
  readonly usedVocabularyIds?: readonly string[];
  readonly presentedVocabularyIds?: readonly string[];
  readonly hints?: readonly FeedbackHint[];
}

export interface LearningRecordRepository {
  load(owner: string, learningLanguage: LearningLanguage, occupation: string): Promise<LearningRecord | undefined>;
  list(owner: string): Promise<readonly LearningRecord[]>;
  record(
    owner: string,
    learningLanguage: LearningLanguage,
    occupation: string,
    update: LearningRecordUpdate,
  ): Promise<void>;
  remove(owner: string, learningLanguage?: LearningLanguage, occupation?: string): Promise<void>;
}

function unique(values: readonly string[] | undefined): string[] {
  return [...new Set(values ?? [])];
}

function stringSet(value: unknown): string[] {
  if (value === undefined) return [];
  if (value instanceof Set) return [...value].filter((item): item is string => typeof item === 'string').sort();
  throw new Error('Invalid learning record set.');
}

export class DynamoLearningRecordRepository implements LearningRecordRepository {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private readonly tableName: string) {}

  private key(owner: string, learningLanguage: LearningLanguage, occupation: string) {
    return { pk: `OWNER#${owner}`, sk: `LEARNING#${learningLanguage}#${occupation}` };
  }

  async load(owner: string, learningLanguage: LearningLanguage, occupation: string) {
    const { Item: item } = await this.client.send(new GetCommand({
      TableName: this.tableName,
      Key: this.key(owner, learningLanguage, occupation),
      ConsistentRead: true,
    }));
    if (!item || typeof item.ttlAt !== 'number' || item.ttlAt <= Math.floor(Date.now() / 1_000)) {
      return undefined;
    }
    return this.read(item);
  }

  async list(owner: string): Promise<readonly LearningRecord[]> {
    const records: LearningRecord[] = [];
    let cursor: Record<string, unknown> | undefined;
    do {
      const { Items = [], LastEvaluatedKey } = await this.client.send(new QueryCommand({
        TableName: this.tableName,
        ConsistentRead: true,
        KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
        FilterExpression: 'ttlAt > :now',
        ExpressionAttributeValues: {
          ':owner': `OWNER#${owner}`,
          ':prefix': 'LEARNING#',
          ':now': Math.floor(Date.now() / 1_000),
        },
        ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
      for (const item of Items) records.push(this.read(item));
      cursor = LastEvaluatedKey;
    } while (cursor);
    return records;
  }

  private read(item: Record<string, unknown>): LearningRecord {
    const match = typeof item.sk === 'string' ? /^LEARNING#([^#]+)#([a-z][a-z0-9_]*)$/.exec(item.sk) : null;
    if (!match || !learningLanguages.has(match[1] as LearningLanguage) || typeof item.lastUsedAt !== 'number') {
      throw new Error('Invalid learning record.');
    }
    const hintCounts: Partial<Record<FeedbackHint, number>> = {};
    for (const hint of feedbackHints) {
      const count = item[`hint_${hint}`];
      if (count === undefined) continue;
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
        throw new Error('Invalid learning record hint count.');
      }
      hintCounts[hint] = count;
    }
    return {
      learningLanguage: match[1] as LearningLanguage,
      occupation: match[2],
      practicedSceneIds: stringSet(item.practicedSceneIds),
      usedVocabularyIds: stringSet(item.usedVocabularyIds),
      presentedVocabularyIds: stringSet(item.presentedVocabularyIds),
      hintCounts,
      lastUsedAt: item.lastUsedAt,
    };
  }

  async record(
    owner: string,
    learningLanguage: LearningLanguage,
    occupation: string,
    update: LearningRecordUpdate,
  ): Promise<void> {
    const now = Date.now();
    const sets: [string, string[]][] = [
      ['practicedSceneIds', update.sceneId ? [update.sceneId] : []],
      ['usedVocabularyIds', unique(update.usedVocabularyIds)],
      ['presentedVocabularyIds', unique(update.presentedVocabularyIds)],
    ];
    const additions: string[] = [];
    const values: Record<string, unknown> = {
      ':lastUsedAt': now,
      ':ttlAt': Math.floor(now / 1_000) + LEARNING_RECORD_RETENTION_SECONDS,
    };
    for (const [name, items] of sets) {
      if (items.length === 0) continue;
      additions.push(`${name} :${name}`);
      values[`:${name}`] = new Set(items);
    }
    for (const hint of unique(update.hints) as FeedbackHint[]) {
      additions.push(`hint_${hint} :one`);
      values[':one'] = 1;
    }
    await this.client.send(new UpdateCommand({
      TableName: this.tableName,
      Key: this.key(owner, learningLanguage, occupation),
      UpdateExpression: [
        'SET lastUsedAt = :lastUsedAt, ttlAt = :ttlAt',
        ...(additions.length ? [`ADD ${additions.join(', ')}`] : []),
      ].join(' '),
      ExpressionAttributeValues: values,
    }));
  }

  async remove(owner: string, learningLanguage?: LearningLanguage, occupation?: string): Promise<void> {
    if (learningLanguage && occupation) {
      await this.client.send(new DeleteCommand({
        TableName: this.tableName,
        Key: this.key(owner, learningLanguage, occupation),
      }));
      return;
    }
    let cursor: Record<string, unknown> | undefined;
    do {
      const { Items = [], LastEvaluatedKey } = await this.client.send(new QueryCommand({
        TableName: this.tableName,
        ConsistentRead: true,
        KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':owner': `OWNER#${owner}`, ':prefix': 'LEARNING#' },
        ProjectionExpression: 'pk, sk',
        ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
      for (const item of Items) {
        if (typeof item.sk !== 'string' || !item.sk.startsWith('LEARNING#')) {
          throw new Error('Invalid learning record key.');
        }
        await this.client.send(new DeleteCommand({
          TableName: this.tableName,
          Key: { pk: `OWNER#${owner}`, sk: item.sk },
        }));
      }
      cursor = LastEvaluatedKey;
    } while (cursor);
  }
}

export class MemoryLearningRecordRepository implements LearningRecordRepository {
  private readonly records = new Map<string, LearningRecord>();

  private key(owner: string, learningLanguage: LearningLanguage, occupation: string): string {
    return `${owner}\n${learningLanguage}\n${occupation}`;
  }

  async load(owner: string, learningLanguage: LearningLanguage, occupation: string) {
    return this.records.get(this.key(owner, learningLanguage, occupation));
  }

  async list(owner: string): Promise<readonly LearningRecord[]> {
    return [...this.records.entries()]
      .filter(([key]) => key.startsWith(`${owner}\n`))
      .map(([, value]) => value);
  }

  async record(
    owner: string,
    learningLanguage: LearningLanguage,
    occupation: string,
    update: LearningRecordUpdate,
  ): Promise<void> {
    const key = this.key(owner, learningLanguage, occupation);
    const current = this.records.get(key);
    const hintCounts: Partial<Record<FeedbackHint, number>> = { ...current?.hintCounts };
    for (const hint of unique(update.hints) as FeedbackHint[]) {
      hintCounts[hint] = (hintCounts[hint] ?? 0) + 1;
    }
    const merge = (base: readonly string[] | undefined, extra: readonly string[] | undefined) =>
      unique([...(base ?? []), ...(extra ?? [])]).sort();
    this.records.set(key, {
      learningLanguage,
      occupation,
      practicedSceneIds: merge(current?.practicedSceneIds, update.sceneId ? [update.sceneId] : []),
      usedVocabularyIds: merge(current?.usedVocabularyIds, update.usedVocabularyIds),
      presentedVocabularyIds: merge(current?.presentedVocabularyIds, update.presentedVocabularyIds),
      hintCounts,
      lastUsedAt: Date.now(),
    });
  }

  async remove(owner: string, learningLanguage?: LearningLanguage, occupation?: string): Promise<void> {
    if (learningLanguage && occupation) {
      this.records.delete(this.key(owner, learningLanguage, occupation));
      return;
    }
    for (const key of [...this.records.keys()]) {
      if (key.startsWith(`${owner}\n`)) this.records.delete(key);
    }
  }
}
