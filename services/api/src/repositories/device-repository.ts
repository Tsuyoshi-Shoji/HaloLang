import { createHash } from 'node:crypto';
import { ConditionalCheckFailedException, DynamoDBClient, type DynamoDBClientConfig } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { AppAttestKey, AppAttestKeyStore } from '../security/device-attestation.js';
import type { DevicePlatform } from '../security/device-token.js';

/** 匿名端末記録は最終利用から90日で失効する（015 / 正本）。 */
export const DEVICE_RECORD_TTL_SECONDS = 90 * 86_400;
export const CHALLENGE_TTL_SECONDS = 5 * 60;

export interface DeviceRepository extends AppAttestKeyStore {
  saveChallenge(challenge: string, expiresAt: number): Promise<void>;
  /** 有効期限内のチャレンジを1回だけ消費する。 */
  consumeChallenge(challenge: string, nowSeconds: number): Promise<boolean>;
  touchDevice(deviceId: string, platform: DevicePlatform, nowSeconds: number): Promise<void>;
}

const challengeHash = (challenge: string) => createHash('sha256').update(challenge).digest('hex');

export class MemoryDeviceRepository implements DeviceRepository {
  private readonly challenges = new Map<string, number>();
  private readonly keys = new Map<string, AppAttestKey>();
  readonly devices = new Map<string, { platform: DevicePlatform; lastSeenAt: number }>();

  async saveChallenge(challenge: string, expiresAt: number): Promise<void> {
    this.challenges.set(challengeHash(challenge), expiresAt);
  }

  async consumeChallenge(challenge: string, nowSeconds: number): Promise<boolean> {
    const key = challengeHash(challenge);
    const expiresAt = this.challenges.get(key);
    this.challenges.delete(key);
    return expiresAt !== undefined && expiresAt > nowSeconds;
  }

  async touchDevice(deviceId: string, platform: DevicePlatform, nowSeconds: number): Promise<void> {
    this.devices.set(deviceId, { platform, lastSeenAt: nowSeconds });
  }

  async loadKey(deviceId: string): Promise<AppAttestKey | undefined> {
    return this.keys.get(deviceId);
  }

  async saveKey(deviceId: string, key: AppAttestKey): Promise<void> {
    this.keys.set(deviceId, key);
  }

  async advanceCounter(deviceId: string, keyId: string, previous: number, next: number): Promise<boolean> {
    const current = this.keys.get(deviceId);
    if (!current || current.keyId !== keyId || current.counter !== previous) return false;
    this.keys.set(deviceId, { ...current, counter: next });
    return true;
  }
}

export class DynamoDeviceRepository implements DeviceRepository {
  private readonly client: DynamoDBDocumentClient;

  constructor(private readonly tableName: string, config: DynamoDBClientConfig = {}) {
    if (tableName.trim().length === 0) throw new Error('DynamoDB table missing.');
    this.client = DynamoDBDocumentClient.from(new DynamoDBClient(config), {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  private deviceKey(deviceId: string) {
    return { pk: `DEVICE#${deviceId}`, sk: 'DEVICE' };
  }

  async saveChallenge(challenge: string, expiresAt: number): Promise<void> {
    await this.client.send(new PutCommand({
      TableName: this.tableName,
      Item: { pk: `DEVICE_CHALLENGE#${challengeHash(challenge)}`, sk: 'CHALLENGE', expiresAt, ttlAt: expiresAt + 3600 },
      ConditionExpression: 'attribute_not_exists(pk)',
    }));
  }

  async consumeChallenge(challenge: string, nowSeconds: number): Promise<boolean> {
    try {
      await this.client.send(new DeleteCommand({
        TableName: this.tableName,
        Key: { pk: `DEVICE_CHALLENGE#${challengeHash(challenge)}`, sk: 'CHALLENGE' },
        ConditionExpression: 'expiresAt > :now',
        ExpressionAttributeValues: { ':now': nowSeconds },
      }));
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }

  async touchDevice(deviceId: string, platform: DevicePlatform, nowSeconds: number): Promise<void> {
    await this.client.send(new UpdateCommand({
      TableName: this.tableName,
      Key: this.deviceKey(deviceId),
      UpdateExpression: 'SET platform = :platform, lastSeenAt = :now, ttlAt = :ttl',
      ExpressionAttributeValues: {
        ':platform': platform,
        ':now': nowSeconds,
        ':ttl': nowSeconds + DEVICE_RECORD_TTL_SECONDS,
      },
    }));
  }

  async loadKey(deviceId: string): Promise<AppAttestKey | undefined> {
    const result = await this.client.send(new GetCommand({
      TableName: this.tableName,
      Key: this.deviceKey(deviceId),
      ConsistentRead: true,
    }));
    const item = result.Item;
    if (!item || typeof item.appAttestKeyId !== 'string' ||
        typeof item.appAttestPublicKey !== 'string' || typeof item.appAttestCounter !== 'number') {
      return undefined;
    }
    return { keyId: item.appAttestKeyId, publicKeyPem: item.appAttestPublicKey, counter: item.appAttestCounter };
  }

  async saveKey(deviceId: string, key: AppAttestKey): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    await this.client.send(new UpdateCommand({
      TableName: this.tableName,
      Key: this.deviceKey(deviceId),
      UpdateExpression: 'SET appAttestKeyId = :keyId, appAttestPublicKey = :publicKey, appAttestCounter = :counter, ttlAt = :ttl',
      ExpressionAttributeValues: {
        ':keyId': key.keyId,
        ':publicKey': key.publicKeyPem,
        ':counter': key.counter,
        ':ttl': now + DEVICE_RECORD_TTL_SECONDS,
      },
    }));
  }

  async advanceCounter(deviceId: string, keyId: string, previous: number, next: number): Promise<boolean> {
    try {
      await this.client.send(new UpdateCommand({
        TableName: this.tableName,
        Key: this.deviceKey(deviceId),
        UpdateExpression: 'SET appAttestCounter = :next',
        ConditionExpression: 'appAttestKeyId = :keyId AND appAttestCounter = :previous',
        ExpressionAttributeValues: { ':next': next, ':keyId': keyId, ':previous': previous },
      }));
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }
}
