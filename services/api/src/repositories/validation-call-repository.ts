import { createHmac, randomBytes } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { errors } from '../domain/api-error.js';
import { guardKey } from './user-operations-repository.js';
import type { CallRequest } from '../domain/call-request.js';

const lockKey = { pk: 'VALIDATION_CALL', sk: 'LOCK' };
const sessionKey = (id: string) => ({ pk: `VALIDATION_CALL#${id}`, sk: 'SESSION' });
const seconds = () => Math.floor(Date.now() / 1000);

export type ValidationCallPhase = 'creating' | 'monitoring' | 'stopping' | 'uncertain';
export interface ValidationCall {
  readonly id: string;
  readonly owner: string;
  readonly phase: ValidationCallPhase;
  readonly expiresAt: number;
  readonly updatedAt: number;
  readonly providerCallId?: string;
  readonly stopReason?: 'user' | 'moderation' | 'limit' | 'monitoring';
  readonly stopAccepted?: boolean;
}

function isCall(value: Record<string, unknown> | undefined): value is Record<string, unknown> & ValidationCall {
  return value !== undefined &&
    typeof value.id === 'string' &&
    /^[a-f0-9]{32}$/.test(value.id) &&
    typeof value.owner === 'string' &&
    ['creating', 'monitoring', 'stopping', 'uncertain'].includes(String(value.phase)) &&
    typeof value.expiresAt === 'number' &&
    typeof value.updatedAt === 'number' &&
    (value.providerCallId === undefined || (
      typeof value.providerCallId === 'string' &&
      /^[A-Za-z0-9_-]{1,128}$/.test(value.providerCallId)
    ));
}

export class ValidationCallRepository {
  constructor(
    private readonly table: string,
    private readonly hmacSecret: string,
    private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  ) {
    if (Buffer.byteLength(hmacSecret, 'utf8') < 32) throw errors.unavailable();
  }

  private hash(value: string): string {
    return createHmac('sha256', this.hmacSecret).update(value).digest('hex');
  }

  async reserve(owner: string, idempotencyKey: string, request: CallRequest): Promise<ValidationCall> {
    const now = seconds();
    const id = randomBytes(16).toString('hex');
    const record = {
      id, owner, phase: 'creating' as const, updatedAt: now, expiresAt: now + 120,
    };
    const key = { pk: `VALIDATION_OWNER#${this.hash(owner)}`, sk: `REQUEST#${this.hash(idempotencyKey)}` };
    const fingerprint = this.hash(JSON.stringify(request));
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { ConditionCheck: {
            TableName: this.table, Key: guardKey(owner),
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { Put: {
            TableName: this.table, Item: { ...key, fingerprint, ttlAt: now + 86_400 },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { Put: {
            TableName: this.table, Item: { ...lockKey, id },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { Put: {
            TableName: this.table, Item: { ...sessionKey(id), ...record, ttlAt: now + 7 * 86_400 },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
        ],
      }));
      return record;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') throw error;
      const previous = await this.client.send(new GetCommand({
        TableName: this.table, Key: key, ConsistentRead: true,
      }));
      if (previous.Item) {
        throw errors.conflict(previous.Item.fingerprint === fingerprint
          ? 'CALL_ALREADY_REQUESTED' : 'IDEMPOTENCY_CONFLICT');
      }
      const blocked = await this.client.send(new GetCommand({
        TableName: this.table, Key: guardKey(owner), ConsistentRead: true,
      }));
      if (blocked.Item) throw errors.notAvailable();
      const active = await this.client.send(new GetCommand({
        TableName: this.table, Key: lockKey, ConsistentRead: true,
      }));
      if (active.Item) throw errors.rateLimited(120);
      throw error;
    }
  }

  async get(id: string): Promise<ValidationCall | undefined> {
    if (!/^[a-f0-9]{32}$/.test(id)) return undefined;
    const { Item } = await this.client.send(new GetCommand({
      TableName: this.table, Key: sessionKey(id), ConsistentRead: true,
    }));
    if (!Item) return undefined;
    if (!isCall(Item)) throw errors.unavailable();
    return Item;
  }

  async isBlocked(owner: string): Promise<boolean> {
    const result = await this.client.send(new GetCommand({
      TableName: this.table, Key: guardKey(owner), ConsistentRead: true,
    }));
    return result.Item !== undefined;
  }

  async getLocked(): Promise<ValidationCall | undefined> {
    const { Item } = await this.client.send(new GetCommand({
      TableName: this.table, Key: lockKey, ConsistentRead: true,
    }));
    if (!Item) return undefined;
    if (typeof Item.id !== 'string') throw errors.unavailable();
    const call = await this.get(Item.id);
    if (!call) throw errors.unavailable();
    return call;
  }

  async attachProvider(id: string, providerCallId: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(providerCallId)) throw errors.validation();
    await this.client.send(new UpdateCommand({
      TableName: this.table, Key: sessionKey(id),
      UpdateExpression: 'SET providerCallId = :provider, updatedAt = :now',
      ConditionExpression: '#phase = :creating AND attribute_not_exists(providerCallId)',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: { ':provider': providerCallId, ':now': seconds(), ':creating': 'creating' },
    }));
  }

  async markMonitoring(id: string): Promise<void> {
    const now = seconds();
    await this.client.send(new UpdateCommand({
      TableName: this.table, Key: sessionKey(id),
      UpdateExpression: 'SET #phase = :monitoring, updatedAt = :now',
      ConditionExpression: '#phase = :creating AND attribute_exists(providerCallId) AND expiresAt > :now',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: { ':monitoring': 'monitoring', ':creating': 'creating', ':now': now },
    }));
  }

  async heartbeat(id: string): Promise<void> {
    await this.client.send(new UpdateCommand({
      TableName: this.table, Key: sessionKey(id),
      UpdateExpression: 'SET updatedAt = :now',
      ConditionExpression: '#phase = :monitoring',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: { ':monitoring': 'monitoring', ':now': seconds() },
    }));
  }

  async requestStop(id: string, reason: 'user' | 'moderation' | 'limit' | 'monitoring'): Promise<void> {
    await this.client.send(new UpdateCommand({
      TableName: this.table, Key: sessionKey(id),
      UpdateExpression: 'SET #phase = :stopping, stopReason = if_not_exists(stopReason, :reason), updatedAt = :now',
      ConditionExpression: 'attribute_exists(pk) AND #phase IN (:creating, :monitoring, :stopping)',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: {
        ':stopping': 'stopping', ':creating': 'creating', ':monitoring': 'monitoring',
        ':reason': reason, ':now': seconds(),
      },
    }));
  }

  async recordStopTarget(id: string, providerCallId: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(providerCallId)) throw errors.validation();
    await this.client.send(new UpdateCommand({
      TableName: this.table, Key: sessionKey(id),
      UpdateExpression: 'SET #phase = :stopping, providerCallId = :provider, stopReason = if_not_exists(stopReason, :reason), updatedAt = :now',
      ConditionExpression: 'attribute_exists(pk) AND #phase IN (:creating, :monitoring, :stopping) AND (attribute_not_exists(providerCallId) OR providerCallId = :provider)',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: {
        ':stopping': 'stopping', ':creating': 'creating', ':monitoring': 'monitoring',
        ':provider': providerCallId, ':reason': 'monitoring', ':now': seconds(),
      },
    }));
  }

  async markStopAccepted(id: string): Promise<void> {
    await this.client.send(new UpdateCommand({
      TableName: this.table, Key: sessionKey(id),
      UpdateExpression: 'SET stopAccepted = :yes, updatedAt = :now',
      ConditionExpression: '#phase = :stopping',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: { ':yes': true, ':stopping': 'stopping', ':now': seconds() },
    }));
  }

  async markUncertain(id: string): Promise<void> {
    await this.client.send(new UpdateCommand({
      TableName: this.table, Key: sessionKey(id),
      UpdateExpression: 'SET #phase = :uncertain, updatedAt = :now',
      ConditionExpression: 'attribute_exists(pk) AND #phase = :creating',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: { ':uncertain': 'uncertain', ':creating': 'creating', ':now': seconds() },
    }));
  }
}
