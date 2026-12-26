import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { errors } from '../domain/api-error.js';
import { guardKey } from './user-operations-repository.js';

const idleSeconds = 30 * 60;
const markerSeconds = 24 * 60 * 60;
export const callKey = (owner: string) => ({ pk: `SESSION#${owner}`, sk: 'VOICE_CALL' });
const startKey = (owner: string, callId: string) => ({ pk: `SESSION#${owner}`, sk: `VOICE_START#${callId}` });
export const cancelKey = (owner: string, callId: string, requestId: string) =>
  ({ pk: `SESSION#${owner}`, sk: `VOICE_CANCEL#${callId}#${requestId}` });
export const callRetentionGateKey = { pk: 'COST_GUARD#CALL_RETENTION_GATE', sk: 'STATE' } as const;

export interface CallRepository {
  start(subject: string, callId: string, fingerprint: string, now: number): Promise<number>;
  reserve(subject: string, callId: string, requestId: string, month: string, amount: number, limit: number, reset: number, now: number): Promise<boolean>;
  cancel(subject: string, callId: string, requestId: string, now: number): Promise<void>;
  end(subject: string, callId: string): Promise<void>;
  isActive(subject: string, callId: string, fingerprint: string, now: number, requestId?: string): Promise<boolean>;
}

export class MemoryCallRepository implements CallRepository {
  private readonly calls = new Map<string, { callId: string; fingerprint: string; expiresAt: number; ended: boolean }>();
  private readonly starts = new Map<string, { fingerprint: string; expiresAt: number }>();
  private readonly cancelled = new Map<string, number>();
  private readonly reserved = new Set<string>();
  private readonly totals = new Map<string, number>();

  async start(subject: string, callId: string, fingerprint: string, now: number): Promise<number> {
    const key = `${subject}:${callId}`;
    const previous = this.starts.get(key);
    const active = this.calls.get(subject);
    if (previous && previous.expiresAt > now) {
      if (previous.fingerprint !== fingerprint) throw errors.conflict('IDEMPOTENCY_CONFLICT');
      if (!active || active.callId !== callId || active.ended || active.expiresAt <= now) {
        throw errors.conflict('CALL_ENDED');
      }
      return active.expiresAt;
    }
    if (active && !active.ended && active.expiresAt > now) throw errors.conflict('CALL_IN_PROGRESS');
    const expiresAt = now + idleSeconds;
    this.calls.set(subject, { callId, fingerprint, expiresAt, ended: false });
    this.starts.set(key, { fingerprint, expiresAt: now + markerSeconds });
    return expiresAt;
  }

  async reserve(subject: string, callId: string, requestId: string, month: string, amount: number, limit: number, _reset: number, now: number): Promise<boolean> {
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(limit) || limit <= 0) throw errors.unavailable();
    const call = this.calls.get(subject);
    if (!call || call.callId !== callId || call.ended || call.expiresAt <= now) throw errors.notFound();
    const key = `${subject}:${callId}:${requestId}`;
    if ((this.cancelled.get(key) ?? 0) > now) throw errors.conflict('TURN_CANCELLED');
    if (this.reserved.has(`${subject}:${requestId}`)) throw errors.conflict('REQUEST_ALREADY_PROCESSED');
    const totalKey = `${subject}:${month}`;
    const total = (this.totals.get(totalKey) ?? 0) + amount;
    if (total > limit) return false;
    this.totals.set(totalKey, total);
    this.reserved.add(`${subject}:${requestId}`);
    call.expiresAt = now + idleSeconds;
    return true;
  }

  async cancel(subject: string, callId: string, requestId: string, now: number): Promise<void> {
    const call = this.calls.get(subject);
    if (!call || call.callId !== callId || call.ended || call.expiresAt <= now) throw errors.notFound();
    this.cancelled.set(`${subject}:${callId}:${requestId}`, now + markerSeconds);
  }

  async end(subject: string, callId: string): Promise<void> {
    const call = this.calls.get(subject);
    if (!call || call.callId !== callId) throw errors.notFound();
    call.ended = true;
  }

  async isActive(subject: string, callId: string, fingerprint: string, now: number, requestId?: string): Promise<boolean> {
    const call = this.calls.get(subject);
    return !!call && call.callId === callId && call.fingerprint === fingerprint && !call.ended &&
      call.expiresAt > now && (!requestId || (this.cancelled.get(`${subject}:${callId}:${requestId}`) ?? 0) <= now);
  }
}

export class DynamoCallRepository implements CallRepository {
  constructor(
    private readonly table: string,
    private readonly retentionGateTable?: string,
    private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  ) {}

  private owner(subject: string) { return `device:${subject}`; }
  private async get(key: { pk: string; sk: string }) {
    return (await this.client.send(new GetCommand({ TableName: this.table, Key: key, ConsistentRead: true }))).Item;
  }

  async start(subject: string, callId: string, fingerprint: string, now: number): Promise<number> {
    const owner = this.owner(subject);
    const expiresAt = now + idleSeconds;
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: [
        { ConditionCheck: { TableName: this.table, Key: guardKey(subject), ConditionExpression: 'attribute_not_exists(pk)' } },
        ...(this.retentionGateTable ? [{
          ConditionCheck: {
            TableName: this.retentionGateTable,
            Key: callRetentionGateKey,
            ConditionExpression: 'attribute_not_exists(pk)',
          },
        }] : []),
        { Put: {
          TableName: this.table, Item: { ...startKey(owner, callId), fingerprint, ttlAt: now + markerSeconds },
          ConditionExpression: 'attribute_not_exists(pk) OR ttlAt <= :now', ExpressionAttributeValues: { ':now': now },
        } },
        { Put: {
          TableName: this.table, Item: { ...callKey(owner), callId, fingerprint, status: 'ACTIVE', expiresAt, ttlAt: expiresAt },
          ConditionExpression: 'attribute_not_exists(pk) OR expiresAt <= :now OR #status = :ended',
          ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':now': now, ':ended': 'ENDED' },
        } },
      ] }));
      return expiresAt;
    } catch (error) {
      if (!(error instanceof TransactionCanceledException)) throw error;
      if (error.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') throw errors.notAvailable();
      if (this.retentionGateTable && error.CancellationReasons?.[1]?.Code === 'ConditionalCheckFailed') {
        throw errors.notAvailable();
      }
      const startConditionIndex = this.retentionGateTable ? 2 : 1;
      if (error.CancellationReasons?.[startConditionIndex]?.Code === 'ConditionalCheckFailed') {
        const [marker, active] = await Promise.all([this.get(startKey(owner, callId)), this.get(callKey(owner))]);
        if (!marker || typeof marker.ttlAt !== 'number' || marker.ttlAt <= now) throw error;
        if (marker.fingerprint !== fingerprint) throw errors.conflict('IDEMPOTENCY_CONFLICT');
        if (!active || active.callId !== callId || active.fingerprint !== fingerprint || active.status !== 'ACTIVE' ||
            typeof active.expiresAt !== 'number' || active.expiresAt <= now) {
          throw errors.conflict('CALL_ENDED');
        }
        return active.expiresAt;
      }
      if (error.CancellationReasons?.[startConditionIndex + 1]?.Code === 'ConditionalCheckFailed') {
        throw errors.conflict('CALL_IN_PROGRESS');
      }
      throw error;
    }
  }

  async reserve(subject: string, callId: string, requestId: string, month: string, amount: number, limit: number, reset: number, now: number): Promise<boolean> {
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(limit) || limit <= 0) throw errors.unavailable();
    if (amount > limit) return false;
    const owner = this.owner(subject);
    const expiresAt = now + idleSeconds;
    const callConditionIndex = this.retentionGateTable ? 2 : 1;
    const cancelConditionIndex = callConditionIndex + 1;
    const requestConditionIndex = callConditionIndex + 2;
    const costConditionIndex = callConditionIndex + 3;
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: [
        { ConditionCheck: { TableName: this.table, Key: guardKey(subject), ConditionExpression: 'attribute_not_exists(pk)' } },
        ...(this.retentionGateTable ? [{
          ConditionCheck: {
            TableName: this.retentionGateTable,
            Key: callRetentionGateKey,
            ConditionExpression: 'attribute_not_exists(pk)',
          },
        }] : []),
        { Update: {
          TableName: this.table, Key: callKey(owner),
          ConditionExpression: 'callId = :callId AND #status = :active AND expiresAt > :now',
          UpdateExpression: 'SET expiresAt = :expires, ttlAt = :expires',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':callId': callId, ':active': 'ACTIVE', ':now': now, ':expires': expiresAt },
        } },
        { ConditionCheck: {
          TableName: this.table, Key: cancelKey(owner, callId, requestId),
          ConditionExpression: 'attribute_not_exists(pk) OR ttlAt <= :now', ExpressionAttributeValues: { ':now': now },
        } },
        { Update: {
          TableName: this.table, Key: { pk: `SESSION#${owner}`, sk: `REQUEST#${requestId}` },
          ConditionExpression: '#status = :active AND attribute_not_exists(reservedMicroyen)',
          UpdateExpression: 'SET reservedMicroyen = :amount',
          ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':active': 'IN_PROGRESS', ':amount': amount },
        } },
        { Update: {
          TableName: this.table, Key: { pk: `SESSION#${owner}`, sk: `VOICE_COST#${month}` },
          ConditionExpression: 'attribute_not_exists(pk) OR reservedMicroyen <= :remaining',
          UpdateExpression: 'SET ttlAt = :reset ADD reservedMicroyen :amount',
          ExpressionAttributeValues: { ':remaining': limit - amount, ':amount': amount, ':reset': reset },
        } },
      ] }));
      return true;
    } catch (error) {
      if (!(error instanceof TransactionCanceledException)) throw error;
      const reasons = error.CancellationReasons;
      if (reasons?.[0]?.Code === 'ConditionalCheckFailed') throw errors.notAvailable();
      if (this.retentionGateTable && reasons?.[1]?.Code === 'ConditionalCheckFailed') {
        throw errors.notAvailable();
      }
      if (reasons?.[callConditionIndex]?.Code === 'ConditionalCheckFailed') throw errors.notFound();
      if (reasons?.[cancelConditionIndex]?.Code === 'ConditionalCheckFailed') {
        throw errors.conflict('TURN_CANCELLED');
      }
      if (reasons?.[requestConditionIndex]?.Code === 'ConditionalCheckFailed') {
        throw errors.conflict('REQUEST_ALREADY_PROCESSED');
      }
      if (reasons?.[costConditionIndex]?.Code === 'ConditionalCheckFailed') return false;
      throw error;
    }
  }

  async cancel(subject: string, callId: string, requestId: string, now: number): Promise<void> {
    const owner = this.owner(subject);
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: [
        { ConditionCheck: {
          TableName: this.table, Key: callKey(owner),
          ConditionExpression: 'callId = :callId AND #status = :active AND expiresAt > :now',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':callId': callId, ':active': 'ACTIVE', ':now': now },
        } },
        { Put: { TableName: this.table, Item: { ...cancelKey(owner, callId, requestId), ttlAt: now + markerSeconds } } },
      ] }));
    } catch (error) {
      if (error instanceof TransactionCanceledException && error.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') throw errors.notFound();
      throw error;
    }
  }

  async end(subject: string, callId: string): Promise<void> {
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: [{ Update: {
        TableName: this.table, Key: callKey(this.owner(subject)), ConditionExpression: 'callId = :callId',
        UpdateExpression: 'SET #status = :ended', ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':callId': callId, ':ended': 'ENDED' },
      } }] }));
    } catch (error) {
      if (error instanceof TransactionCanceledException && error.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') throw errors.notFound();
      throw error;
    }
  }

  async isActive(subject: string, callId: string, fingerprint: string, now: number, requestId?: string): Promise<boolean> {
    const owner = this.owner(subject);
    const [active, cancelled] = await Promise.all([
      this.get(callKey(owner)),
      requestId ? this.get(cancelKey(owner, callId, requestId)) : Promise.resolve(undefined),
    ]);
    return !!active && active.callId === callId && active.fingerprint === fingerprint && active.status === 'ACTIVE' &&
      typeof active.expiresAt === 'number' && active.expiresAt > now &&
      (!cancelled || (typeof cancelled.ttlAt === 'number' && cancelled.ttlAt <= now));
  }
}
