import {
  DynamoDBClient,
  TransactionCanceledException,
  type DynamoDBClientConfig,
} from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { ChatRequest, ChatScenario } from '../domain/chat-request.js';
import { errors } from '../domain/api-error.js';
import { FREE_CHAT_MONTHLY_MICROYEN } from '../domain/chat-cost.js';
import {
  feedbackAxes,
  feedbackContent,
  feedbackHints,
  type SavedFeedback,
} from '../domain/feedback.js';
import { guardKey, reportableResponseKey } from './user-operations-repository.js';
import { callKey, cancelKey } from './call-repository.js';

export type SavedMessage = ChatRequest['history'][number] & {
  readonly id?: string;
  readonly sentAt?: number;
  readonly generationRequestId?: string;
};

export type SavedConversation = Pick<ChatRequest, 'partnerId' | 'conversationMode'> & {
  readonly revision: string;
  readonly history: readonly SavedMessage[];
  readonly createdAt?: number;
  readonly updatedAt?: number;
  readonly feedback?: SavedFeedback;
  readonly scenario?: ChatScenario;
};

export type ConversationSummary = Pick<SavedConversation, 'partnerId' | 'conversationMode' | 'scenario'> & {
  readonly id: string;
  readonly updatedAt: number;
  readonly preview?: string;
};

type FeedbackAxis = (typeof feedbackAxes)[number];
type FeedbackHint = (typeof feedbackHints)[number];

export interface DailyFeedbackRecord {
  readonly date: string;
  readonly chat?: SavedFeedback;
  readonly call?: SavedFeedback;
  readonly callAggregate?: {
    readonly sessionCount: number;
    readonly sessionIds: readonly string[];
    readonly scoreTotals: Readonly<Record<FeedbackAxis, number>>;
    readonly scoreCounts: Readonly<Record<FeedbackAxis, number>>;
    readonly hintCounts: Readonly<Record<FeedbackHint, number>>;
  };
}

export interface ChatHistoryRepository {
  list(owner: string, after?: string): Promise<{
    readonly conversations: readonly ConversationSummary[];
    readonly next?: string;
  }>;
  remove(owner: string, id?: string): Promise<void>;
}

export interface ChatFeedbackRepository {
  updateFeedback(owner: string, id: string, revision: string, feedback?: SavedFeedback): Promise<void>;
  loadDaily(owner: string, date: string): Promise<DailyFeedbackRecord | undefined>;
  listDaily(owner: string, month: string): Promise<readonly DailyFeedbackRecord[]>;
  saveDaily(owner: string, record: DailyFeedbackRecord): Promise<void>;
  deleteDaily(owner: string, date: string, kind: 'chat' | 'call'): Promise<void>;
}

export interface ChatConversationRepository {
  load(owner: string, id: string, forGeneration?: boolean): Promise<SavedConversation | undefined>;
  save(
    owner: string,
    id: string,
    conversation: SavedConversation,
    previousRevision: string | undefined,
    call?: { readonly subject: string; readonly callId: string; readonly fingerprint: string; readonly requestId: string },
  ): Promise<void>;
}

export interface RequestRecord {
  readonly sessionId: string;
  readonly requestId: string;
  readonly fingerprint: string;
  readonly expiresAt: number;
}

export interface ChatRepository {
  reserveFreeChatCost(owner: string, requestId: string, month: string, amount: number, reset: number): Promise<boolean>;
  consumeRateLimit(
    key: string,
    windowStart: number,
    limit: number,
    expiresAt: number,
  ): Promise<boolean>;
  claimRequest(record: RequestRecord): Promise<
    | { readonly result: 'claimed' }
    | { readonly result: 'conflict' }
    | { readonly result: 'in_progress' }
    | { readonly result: 'processed' }
  >;
  claimActiveGeneration(
    sessionId: string,
    requestId: string,
    lockExpiresAt: number,
  ): Promise<boolean>;
  completeRequest(sessionId: string, requestId: string): Promise<void>;
  releaseActiveGeneration(sessionId: string, requestId: string): Promise<void>;
}

export class MemoryChatRepository implements ChatRepository {
  private readonly requests = new Map<string, RequestRecord & { status: string; reserved?: boolean }>();
  private readonly active = new Map<string, { requestId: string; expiresAt: number }>();
  private readonly limits = new Map<string, { count: number; expiresAt: number }>();

  async reserveFreeChatCost(owner: string, requestId: string, month: string, amount: number, reset: number) {
    const request = this.requests.get(`${owner}:${requestId}`);
    if (!request || request.status !== 'IN_PROGRESS' || request.reserved) throw errors.conflict('REQUEST_ALREADY_PROCESSED');
    const key = `cost:${owner}:${month}`;
    const total = (this.limits.get(key)?.count ?? 0) + amount;
    if (total > FREE_CHAT_MONTHLY_MICROYEN) return false;
    this.limits.set(key, { count: total, expiresAt: reset });
    request.reserved = true;
    return true;
  }

  async consumeRateLimit(
    key: string,
    windowStart: number,
    limit: number,
    expiresAt: number,
  ): Promise<boolean> {
    const mapKey = `${key}:${windowStart}`;
    const now = Math.floor(Date.now() / 1_000);
    const current = this.limits.get(mapKey);
    if (current && current.expiresAt > now && current.count >= limit) {
      return false;
    }
    this.limits.set(mapKey, {
      count: current && current.expiresAt > now ? current.count + 1 : 1,
      expiresAt,
    });
    for (const [storedKey, storedValue] of this.limits) {
      if (storedValue.expiresAt <= now) this.limits.delete(storedKey);
    }
    return true;
  }

  async claimRequest(record: RequestRecord): Promise<
    | { readonly result: 'claimed' }
    | { readonly result: 'conflict' }
    | { readonly result: 'in_progress' }
    | { readonly result: 'processed' }
  > {
    const key = `${record.sessionId}:${record.requestId}`;
    const existing = this.requests.get(key);
    if (existing) {
      if (existing.fingerprint !== record.fingerprint) {
        return { result: 'conflict' };
      }
      return {
        result:
          existing.status === 'COMPLETE' || existing.status === 'FAILED'
            ? 'processed'
            : 'in_progress',
      };
    }
    this.requests.set(key, { ...record, status: 'IN_PROGRESS' });
    return { result: 'claimed' };
  }

  async claimActiveGeneration(
    sessionId: string,
    requestId: string,
    lockExpiresAt: number,
  ): Promise<boolean> {
    const existing = this.active.get(sessionId);
    const now = Math.floor(Date.now() / 1_000);
    if (existing && existing.expiresAt > now) return false;
    this.active.set(sessionId, { requestId, expiresAt: lockExpiresAt });
    return true;
  }

  async completeRequest(sessionId: string, requestId: string): Promise<void> {
    const key = `${sessionId}:${requestId}`;
    const record = this.requests.get(key);
    if (record) this.requests.set(key, { ...record, status: 'COMPLETE' });
  }

  async releaseActiveGeneration(
    sessionId: string,
    requestId: string,
  ): Promise<void> {
    if (this.active.get(sessionId)?.requestId === requestId) {
      this.active.delete(sessionId);
    }
  }
}

export class DynamoChatRepository implements ChatRepository {
  private readonly documentClient: DynamoDBDocumentClient;
  private readonly tableName: string;

  constructor(
    tableName: string,
    config: DynamoDBClientConfig = {},
  ) {
    if (tableName.trim().length === 0) throw new Error('DynamoDB table missing.');
    this.tableName = tableName;
    this.documentClient = DynamoDBDocumentClient.from(
      new DynamoDBClient(config),
      { marshallOptions: { removeUndefinedValues: true } },
    );
  }

  async reserveFreeChatCost(owner: string, requestId: string, month: string, amount: number, reset: number) {
    if (amount > FREE_CHAT_MONTHLY_MICROYEN) return false;
    const pk = `SESSION#${owner}`;
    try {
      await this.documentClient.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.tableName,
            Key: { pk, sk: `REQUEST#${requestId}` },
            ConditionExpression: '#status = :active AND attribute_not_exists(reservedMicroyen)',
            UpdateExpression: 'SET reservedMicroyen = :amount',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':active': 'IN_PROGRESS', ':amount': amount },
          } },
          { Update: {
            TableName: this.tableName,
            Key: { pk, sk: `FREE_CHAT_COST#${month}` },
            ConditionExpression: 'attribute_not_exists(pk) OR reservedMicroyen <= :remaining',
            UpdateExpression: 'SET ttlAt = :reset ADD reservedMicroyen :amount',
            ExpressionAttributeValues: { ':remaining': FREE_CHAT_MONTHLY_MICROYEN - amount, ':amount': amount, ':reset': reset },
          } },
        ],
      }));
      return true;
    } catch (error) {
      if (error instanceof TransactionCanceledException) {
        if (error.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') throw errors.conflict('REQUEST_ALREADY_PROCESSED');
        if (error.CancellationReasons?.[1]?.Code === 'ConditionalCheckFailed') return false;
      }
      throw error;
    }
  }

  async consumeRateLimit(
    key: string,
    windowStart: number,
    limit: number,
    expiresAt: number,
  ): Promise<boolean> {
    try {
      await this.documentClient.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `RATE#${key}`, sk: `WINDOW#${windowStart}` },
          UpdateExpression: 'SET ttlAt = :ttl ADD #count :one',
          ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
          ExpressionAttributeNames: { '#count': 'count' },
          ExpressionAttributeValues: {
            ':ttl': expiresAt,
            ':one': 1,
            ':limit': limit,
          },
        }),
      );
      return true;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        error.name === 'ConditionalCheckFailedException'
      ) {
        return false;
      }
      throw error;
    }
  }

  async claimRequest(record: RequestRecord): Promise<
    | { readonly result: 'claimed' }
    | { readonly result: 'conflict' }
    | { readonly result: 'in_progress' }
    | { readonly result: 'processed' }
  > {
    const key = {
      pk: `SESSION#${record.sessionId}`,
      sk: `REQUEST#${record.requestId}`,
    };
    const now = Math.floor(Date.now() / 1_000);
    try {
      await this.documentClient.send(
        new PutCommand({
          TableName: this.tableName,
          Item: {
            ...key,
            fingerprint: record.fingerprint,
            status: 'IN_PROGRESS',
            ttlAt: record.expiresAt,
          },
          ConditionExpression: 'attribute_not_exists(pk) OR ttlAt <= :now',
          ExpressionAttributeValues: { ':now': now },
        }),
      );
      return { result: 'claimed' };
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('name' in error) ||
        error.name !== 'ConditionalCheckFailedException'
      ) {
        throw error;
      }
      const existing = await this.documentClient.send(
        new GetCommand({ TableName: this.tableName, Key: key, ConsistentRead: true }),
      );
      if (!existing.Item) throw error;
      if (existing.Item.fingerprint !== record.fingerprint) {
        return { result: 'conflict' };
      }
      return {
        result:
          existing.Item.status === 'COMPLETE' || existing.Item.status === 'FAILED'
            ? 'processed'
            : 'in_progress',
      };
    }
  }

  async claimActiveGeneration(
    sessionId: string,
    requestId: string,
    lockExpiresAt: number,
  ): Promise<boolean> {
    const now = Math.floor(Date.now() / 1_000);
    try {
      await this.documentClient.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `SESSION#${sessionId}`, sk: 'ACTIVE' },
          UpdateExpression: 'SET requestId = :requestId, lockExpiresAt = :expires',
          ConditionExpression:
            'attribute_not_exists(requestId) OR lockExpiresAt <= :now',
          ExpressionAttributeValues: {
            ':requestId': requestId,
            ':expires': lockExpiresAt,
            ':now': now,
          },
        }),
      );
      return true;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        error.name === 'ConditionalCheckFailedException'
      ) {
        return false;
      }
      throw error;
    }
  }

  async completeRequest(sessionId: string, requestId: string): Promise<void> {
    await this.documentClient.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: {
          pk: `SESSION#${sessionId}`,
          sk: `REQUEST#${requestId}`,
        },
        UpdateExpression: 'SET #status = :complete',
        ConditionExpression: 'attribute_exists(pk)',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':complete': 'COMPLETE' },
      }),
    );
  }

  async releaseActiveGeneration(
    sessionId: string,
    requestId: string,
  ): Promise<void> {
    try {
      await this.documentClient.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: { pk: `SESSION#${sessionId}`, sk: 'ACTIVE' },
          ConditionExpression: 'requestId = :requestId',
          ExpressionAttributeValues: { ':requestId': requestId },
        }),
      );
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        error.name === 'ConditionalCheckFailedException'
      ) {
        return;
      }
      throw error;
    }
  }

}

const HISTORY_RETENTION_MS = 90 * 86_400_000;

function readScenario(value: unknown): ChatScenario | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null ||
      !('occupation' in value) || typeof value.occupation !== 'string' ||
      !('sceneId' in value) || typeof value.sceneId !== 'string') {
    throw new Error('Invalid conversation scenario.');
  }
  return { occupation: value.occupation, sceneId: value.sceneId };
}

function isFeedbackDate(value: string): boolean {
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === value;
}

export class DynamoChatConversations implements ChatConversationRepository, ChatHistoryRepository, ChatFeedbackRepository {
    private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

    constructor(
      private readonly tableName: string,
    ) {}

    private key(owner: string, id: string) {
      return { pk: `OWNER#${owner}`, sk: `CONVERSATION#${id.toLowerCase()}` };
    }

    async load(owner: string, id: string, forGeneration = false): Promise<SavedConversation | undefined> {
      const { Item: item } = await this.client.send(new GetCommand({
        TableName: this.tableName,
        Key: this.key(owner, id),
        ConsistentRead: true,
      }));
      if (!item) return undefined;
      if (typeof item.ttlAt !== 'number') throw new Error('Invalid conversation TTL.');
      if (item.ttlAt <= Math.floor(Date.now() / 1_000)) return undefined;
      if (item.deleted === true) {
        if (forGeneration) throw errors.notFound();
        return undefined;
      }
      if (typeof item.updatedAt !== 'number' || item.updatedAt <= Date.now() - HISTORY_RETENTION_MS) return undefined;
      if (
        typeof item.partnerId !== 'string' ||
        typeof item.revision !== 'string' ||
        (item.conversationMode !== 'daily' && item.conversationMode !== 'business') ||
        !Array.isArray(item.history)
      ) {
        throw new Error('Invalid conversation state.');
      }
      const history: SavedConversation['history'][number][] = [];
      for (const message of item.history as unknown[]) {
        if (
          typeof message !== 'object' ||
          message === null ||
          !('role' in message) ||
          (message.role !== 'assistant' && message.role !== 'user') ||
          !('text' in message) ||
          typeof message.text !== 'string'
        ) {
          throw new Error('Invalid conversation message.');
        }
        history.push({
          role: message.role,
          text: message.text,
          ...('id' in message && typeof message.id === 'string' ? { id: message.id } : {}),
          ...('sentAt' in message && typeof message.sentAt === 'number' ? { sentAt: message.sentAt } : {}),
          ...('generationRequestId' in message && typeof message.generationRequestId === 'string'
            ? { generationRequestId: message.generationRequestId }
            : {}),
        });
      }
      const feedback = this.readFeedback(item.feedback);
      const scenario = readScenario(item.scenario);
      return {
        partnerId: item.partnerId,
        conversationMode: item.conversationMode,
        revision: item.revision,
        history,
        createdAt: typeof item.createdAt === 'number'
          ? item.createdAt : item.updatedAt,
        updatedAt: item.updatedAt,
        ...(feedback ? { feedback } : {}),
        ...(scenario ? { scenario } : {}),
      };
    }

    private readFeedback(value: unknown): SavedFeedback | undefined {
      if (value === undefined) return undefined;
      if (!value || typeof value !== 'object' ||
          !('createdAt' in value) || typeof value.createdAt !== 'number' ||
          !('scores' in value) || !('hints' in value)) throw new Error('Invalid stored feedback.');
      const content = feedbackContent({ scores: value.scores, hints: value.hints });
      if (!content) throw new Error('Invalid stored feedback scores.');
      return { ...content, createdAt: value.createdAt };
    }

    async updateFeedback(owner: string, id: string, revision: string, feedback?: SavedFeedback): Promise<void> {
      await this.client.send(new UpdateCommand({
        TableName: this.tableName,
        Key: this.key(owner, id),
        ConditionExpression: 'revision = :revision AND ttlAt > :now AND updatedAt > :cutoff',
        UpdateExpression: feedback ? 'SET feedback = :feedback' : 'REMOVE feedback',
        ExpressionAttributeValues: {
          ':revision': revision,
          ':cutoff': Date.now() - HISTORY_RETENTION_MS,
          ':now': Math.floor(Date.now() / 1_000),
          ...(feedback ? { ':feedback': feedback } : {}),
        },
      }));
    }

    async loadDaily(owner: string, date: string): Promise<DailyFeedbackRecord | undefined> {
      const { Item: item } = await this.client.send(new GetCommand({
        TableName: this.tableName,
        Key: { pk: `OWNER#${owner}`, sk: `DAILY_FEEDBACK#${date}` },
        ConsistentRead: true,
      }));
      if (!item || typeof item.ttlAt !== 'number' ||
          item.ttlAt <= Math.floor(Date.now() / 1_000)) return undefined;
      return this.readDaily(item, date);
    }

    async listDaily(owner: string, month: string): Promise<readonly DailyFeedbackRecord[]> {
      const { Items = [] } = await this.client.send(new QueryCommand({
        TableName: this.tableName,
        ConsistentRead: true,
        KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
        FilterExpression: 'ttlAt > :now',
        ExpressionAttributeValues: {
          ':owner': `OWNER#${owner}`,
          ':prefix': `DAILY_FEEDBACK#${month}-`,
          ':now': Math.floor(Date.now() / 1_000),
        },
      }));
      return Items.map((item) => {
        if (typeof item.sk !== 'string' ||
            !/^DAILY_FEEDBACK#\d{4}-\d{2}-\d{2}$/.test(item.sk)) {
          throw new Error('Invalid daily feedback key.');
        }
        return this.readDaily(item, item.sk.slice('DAILY_FEEDBACK#'.length));
      });
    }

    async saveDaily(owner: string, record: DailyFeedbackRecord): Promise<void> {
      await this.client.send(new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `OWNER#${owner}`,
          sk: `DAILY_FEEDBACK#${record.date}`,
          ...(record.chat ? { chat: record.chat } : {}),
          ...(record.call ? { call: record.call } : {}),
          ...(record.callAggregate ? { callAggregate: record.callAggregate } : {}),
          ttlAt: Math.floor(Date.now() / 1_000) + 90 * 86_400,
        },
      }));
    }

    async deleteDaily(owner: string, date: string, kind: 'chat' | 'call'): Promise<void> {
      const current = await this.loadDaily(owner, date);
      if (!current) return;
      const next: DailyFeedbackRecord = {
        date,
        ...(kind === 'chat' ? {} : current.chat ? { chat: current.chat } : {}),
        ...(kind === 'call' ? {} : current.call ? { call: current.call } : {}),
        ...(kind === 'call' && current.callAggregate
          ? {}
          : current.callAggregate ? { callAggregate: current.callAggregate } : {}),
      };
      if (!next.chat && !next.call) {
        await this.client.send(new DeleteCommand({
          TableName: this.tableName,
          Key: { pk: `OWNER#${owner}`, sk: `DAILY_FEEDBACK#${date}` },
        }));
      } else {
        await this.saveDaily(owner, next);
      }
    }

    private readDaily(item: Record<string, unknown>, date: string): DailyFeedbackRecord {
      const chat = item.chat === undefined ? undefined : this.readFeedback(item.chat);
      const call = item.call === undefined ? undefined : this.readFeedback(item.call);
      if (item.chat !== undefined && !chat || item.call !== undefined && !call) {
        throw new Error('Invalid stored daily feedback.');
      }
      let callAggregate: DailyFeedbackRecord['callAggregate'];
      if (item.callAggregate !== undefined) {
        const aggregate = item.callAggregate;
        if (!aggregate || typeof aggregate !== 'object' ||
            !('sessionCount' in aggregate) || typeof aggregate.sessionCount !== 'number' ||
            !('sessionIds' in aggregate) || !Array.isArray(aggregate.sessionIds) ||
            !('scoreTotals' in aggregate) || !('scoreCounts' in aggregate) ||
            !('hintCounts' in aggregate)) {
          throw new Error('Invalid daily call aggregate.');
        }
        const totals = aggregate.scoreTotals;
        const counts = aggregate.scoreCounts;
        const hints = aggregate.hintCounts;
        if (!totals || typeof totals !== 'object' ||
            !counts || typeof counts !== 'object' ||
            !hints || typeof hints !== 'object') {
          throw new Error('Invalid daily call aggregate.');
        }
        const scoreTotals = {} as Record<FeedbackAxis, number>;
        const scoreCounts = {} as Record<FeedbackAxis, number>;
        const hintCounts = {} as Record<FeedbackHint, number>;
        for (const axis of feedbackAxes) {
          const total = Reflect.get(totals, axis);
          const count = Reflect.get(counts, axis);
          if (typeof total !== 'number' || !Number.isFinite(total) ||
              typeof count !== 'number' || !Number.isInteger(count) ||
              count < 0 || count > aggregate.sessionCount) {
            throw new Error('Invalid daily call score aggregate.');
          }
          scoreTotals[axis] = total;
          scoreCounts[axis] = count;
        }
        for (const hint of feedbackHints) {
          const count = Reflect.get(hints, hint);
          if (typeof count !== 'number' || !Number.isInteger(count) ||
              count < 0 || count > aggregate.sessionCount) {
            throw new Error('Invalid daily call hint aggregate.');
          }
          hintCounts[hint] = count;
        }
        if (aggregate.sessionCount < 1 ||
            aggregate.sessionIds.length !== aggregate.sessionCount ||
            !aggregate.sessionIds.every((id) => typeof id === 'string')) {
          throw new Error('Invalid daily call session aggregate.');
        }
        callAggregate = {
          sessionCount: aggregate.sessionCount,
          sessionIds: aggregate.sessionIds,
          scoreTotals,
          scoreCounts,
          hintCounts,
        };
      }
      return {
        date,
        ...(chat ? { chat } : {}),
        ...(call ? { call } : {}),
        ...(callAggregate ? { callAggregate } : {}),
      };
    }

    async list(owner: string, after?: string) {
      const { Items = [], LastEvaluatedKey } = await this.client.send(new QueryCommand({
        ...this.historyQuery(owner),
        ProjectionExpression: 'sk, partnerId, conversationMode, updatedAt, preview, ttlAt, scenario',
        FilterExpression: 'attribute_not_exists(deleted) AND ttlAt > :now AND updatedAt > :cutoff',
        Limit: 100,
        ...(after ? { ExclusiveStartKey: this.key(owner, after) } : {}),
      }));
      const conversations = Items.map((item): ConversationSummary => {
        if (typeof item.sk !== 'string' || typeof item.partnerId !== 'string' ||
          (item.conversationMode !== 'daily' && item.conversationMode !== 'business') ||
          typeof item.updatedAt !== 'number') {
          throw new Error('Invalid conversation summary.');
        }
        const scenario = readScenario(item.scenario);
        return {
          id: item.sk.slice('CONVERSATION#'.length),
          partnerId: item.partnerId,
          conversationMode: item.conversationMode,
          updatedAt: item.updatedAt,
          ...(typeof item.preview === 'string' ? { preview: item.preview } : {}),
          ...(scenario ? { scenario } : {}),
        };
      });
      return {
        conversations,
        ...(typeof LastEvaluatedKey?.sk === 'string'
          ? { next: LastEvaluatedKey.sk.slice('CONVERSATION#'.length) }
          : {}),
      };
    }

    async remove(owner: string, id?: string): Promise<void> {
      const ttlAt = Math.floor(Date.now() / 1_000) + 86_400;
      if (id) {
        await this.clearDailyFeedback(owner, 'chat');
        await this.client.send(new PutCommand({
          TableName: this.tableName,
          Item: { ...this.key(owner, id), deleted: true, ttlAt },
        }));
        return;
      }
      await this.clearDailyFeedback(owner);
      const deadline = Date.now() + 50_000;
      let cursor: Record<string, string> | undefined;
      do {
        if (Date.now() >= deadline) throw new Error('History deletion deadline exceeded.');
        const { Items = [], LastEvaluatedKey } = await this.client.send(new QueryCommand({
          ...this.historyQuery(owner),
          ProjectionExpression: 'sk',
          FilterExpression: 'attribute_not_exists(deleted)',
          ExpressionAttributeValues: { ':owner': `OWNER#${owner}`, ':prefix': 'CONVERSATION#' },
          ...(cursor ? { ExclusiveStartKey: cursor } : {}),
        }));
        for (let index = 0; index < Items.length; index += 25) {
          let writes = Items.slice(index, index + 25).map(({ sk }) => {
            if (typeof sk !== 'string') throw new Error('Invalid conversation key.');
            return { PutRequest: { Item: { pk: `OWNER#${owner}`, sk, deleted: true, ttlAt } } };
          });
          for (let attempt = 0; writes.length; attempt++) {
            if (attempt === 5 || Date.now() >= deadline) {
              throw new Error('History deletion did not finish.');
            }
            if (attempt) await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt));
            const result = await this.client.send(new BatchWriteCommand({
              RequestItems: { [this.tableName]: writes },
            }));
            const unprocessed = result.UnprocessedItems?.[this.tableName] ?? [];
            writes = writes.filter((write) =>
              unprocessed.some((pending) => pending.PutRequest?.Item?.sk === write.PutRequest.Item.sk));
          }
        }
        cursor = typeof LastEvaluatedKey?.sk === 'string'
          ? { pk: `OWNER#${owner}`, sk: LastEvaluatedKey.sk }
          : undefined;
      } while (cursor);
    }

    private async clearDailyFeedback(
      owner: string,
      kind?: 'chat' | 'call',
    ): Promise<void> {
      const { Items = [] } = await this.client.send(new QueryCommand({
        TableName: this.tableName,
        ConsistentRead: true,
        KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: {
          ':owner': `OWNER#${owner}`,
          ':prefix': 'DAILY_FEEDBACK#',
        },
        ProjectionExpression: 'sk',
      }));
      for (const item of Items) {
        if (typeof item.sk !== 'string') throw new Error('Invalid daily feedback key.');
        const date = item.sk.slice('DAILY_FEEDBACK#'.length);
        if (!isFeedbackDate(date)) throw new Error('Invalid daily feedback key.');
        if (kind) {
          await this.deleteDaily(owner, date, kind);
        } else {
          await this.client.send(new DeleteCommand({
            TableName: this.tableName,
            Key: { pk: `OWNER#${owner}`, sk: item.sk },
          }));
        }
      }
    }

    private historyQuery(owner: string) {
      return {
        TableName: this.tableName,
        ConsistentRead: true,
        KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: {
          ':owner': `OWNER#${owner}`,
          ':prefix': 'CONVERSATION#',
          ':now': Math.floor(Date.now() / 1_000),
          ':cutoff': Date.now() - HISTORY_RETENTION_MS,
        },
      };
    }

    async save(
      owner: string,
      id: string,
      conversation: SavedConversation,
      previousRevision: string | undefined,
      call?: { readonly subject: string; readonly callId: string; readonly fingerprint: string; readonly requestId: string },
    ): Promise<void> {
      const updatedAt = conversation.updatedAt ?? Date.now();
      const now = Math.floor(Date.now() / 1_000);
      const conversationWrite = {
        TableName: this.tableName,
        Item: {
          ...this.key(owner, id),
          ...conversation,
          preview: Array.from(conversation.history.at(-1)?.text ?? '').slice(0, 120).join(''),
          updatedAt,
          ttlAt: Math.floor((updatedAt + HISTORY_RETENTION_MS) / 1000),
        },
        ConditionExpression: previousRevision
          ? 'revision = :revision AND ttlAt > :now AND updatedAt > :cutoff'
          : 'attribute_not_exists(pk) OR ttlAt <= :now OR (attribute_not_exists(deleted) AND (updatedAt <= :cutoff OR attribute_not_exists(updatedAt)))',
        ExpressionAttributeValues: {
          ':now': now,
          ':cutoff': Date.now() - HISTORY_RETENTION_MS,
          ...(previousRevision ? { ':revision': previousRevision } : {}),
        },
      };
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          ...(call ? [
            { ConditionCheck: {
              TableName: this.tableName, Key: guardKey(call.subject),
              ConditionExpression: 'attribute_not_exists(pk)',
            } },
            { ConditionCheck: {
              TableName: this.tableName, Key: callKey(owner),
              ConditionExpression: 'callId = :callId AND fingerprint = :fingerprint AND #status = :active AND expiresAt > :now',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: { ':callId': call.callId, ':fingerprint': call.fingerprint, ':active': 'ACTIVE', ':now': now },
            } },
            { ConditionCheck: {
              TableName: this.tableName, Key: cancelKey(owner, call.callId, call.requestId),
              ConditionExpression: 'attribute_not_exists(pk) OR ttlAt <= :now',
              ExpressionAttributeValues: { ':now': now },
            } },
          ] : []),
          { Put: conversationWrite },
          { Put: {
            TableName: this.tableName,
            Item: {
              ...reportableResponseKey(owner, conversation.revision),
              ttlAt: now + 7 * 86_400,
            },
            ConditionExpression: 'attribute_not_exists(pk) OR ttlAt <= :now',
            ExpressionAttributeValues: { ':now': now },
          } },
        ],
      }));
  }
}
