import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ContactAdminConflict, type ContactAdminStore } from '../handlers/contact-admin.js';
import type { ContactCipher, ContactCiphertext } from '../integrations/contact-cipher.js';
import type { ContactDeviceDisclosure } from '../integrations/contact-device-disclosure.js';
import { incrementUnfinishedContactCount, markEarlyUnfinishedDeletion } from '../integrations/contact-anonymous-count.js';

export class DynamoContactAdminStore implements ContactAdminStore {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(
    private readonly table: string,
    private readonly cipher: ContactCipher,
    private readonly clock = Date.now,
    private readonly index = 'ContactQueue',
    private readonly deviceDisclosure?: ContactDeviceDisclosure,
  ) {}

  async discloseDevice(caseNumber: string, actor: string): Promise<unknown> {
    if (!this.deviceDisclosure) throw new Error('端末記録の開示は未接続です。');
    return this.deviceDisclosure.disclose(caseNumber, actor);
  }

  private audit(caseNumber: string, actor: string, operation: string, now: number) {
    return { Put: {
      TableName: this.table,
      Item: {
        pk: `AUDIT#${caseNumber}`, sk: `${now}#${randomUUID()}`,
        actor, operation, createdAt: now, ttlAt: now + 90 * 86_400,
      },
      ConditionExpression: 'attribute_not_exists(pk)',
    } };
  }

  async list(actor: string, cursor?: string): Promise<unknown> {
    let startKey: Record<string, unknown> | undefined;
    if (cursor) {
      const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid cursor');
      const item = value as Record<string, unknown>;
      if (Object.keys(item).length !== 4 || item.workQueue !== 'CONTACT_CASE' || item.sk !== 'CASE' ||
          typeof item.pk !== 'string' || !/^CASE#[0-9a-f-]{36}$/i.test(item.pk) ||
          typeof item.workOrder !== 'string' || !/^[0-9]{12}#[0-9a-f-]{36}$/i.test(item.workOrder)) {
        throw new Error('invalid cursor');
      }
      startKey = item;
    }
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('unavailable');
    const page = await this.client.send(new QueryCommand({
      TableName: this.table, IndexName: this.index,
      KeyConditionExpression: 'workQueue = :queue',
      ExpressionAttributeValues: { ':queue': 'CONTACT_CASE' },
      Limit: 25, ...(startKey ? { ExclusiveStartKey: startKey } : {}),
    }));
    const rows = await Promise.all((page.Items ?? []).map(async (item) => {
      if (typeof item.pk !== 'string' || !/^CASE#[0-9a-f-]{36}$/i.test(item.pk) || item.sk !== 'CASE') {
        throw new Error('invalid item');
      }
      const result = await this.client.send(new GetCommand({
        TableName: this.table, Key: { pk: item.pk, sk: 'CASE' }, ConsistentRead: true,
      }));
      return result.Item;
    }));
    const readAt = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(readAt) || readAt < now) throw new Error('unavailable');
    const entries = rows.filter((item) => item && typeof item.ttlAt === 'number' && item.ttlAt > readAt);
    if (entries.length) {
      await this.client.send(new TransactWriteCommand({
        TransactItems: entries.flatMap((item) => {
          if (typeof item?.caseNumber !== 'string') throw new Error('invalid case');
          return [
            { ConditionCheck: {
              TableName: this.table, Key: { pk: `CASE#${item.caseNumber}`, sk: 'CASE' },
              ConditionExpression: 'ttlAt > :now', ExpressionAttributeValues: { ':now': readAt },
            } },
            this.audit(item.caseNumber, actor, 'list', now),
          ];
        }),
      }));
    }
    const returnedAt = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(returnedAt) || returnedAt < readAt ||
        entries.some((item) => !item || typeof item.ttlAt !== 'number' || item.ttlAt <= returnedAt)) {
      throw new Error('unavailable');
    }
    return {
      entries: entries.map((item) => ({
        caseNumber: item?.caseNumber, category: item?.category, status: item?.status,
        createdAt: item?.createdAt, revision: item?.revision,
      })),
      nextCursor: page.LastEvaluatedKey ? Buffer.from(JSON.stringify(page.LastEvaluatedKey)).toString('base64url') : null,
    };
  }

  async detail(caseNumber: string, actor: string): Promise<unknown> {
    const now = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('unavailable');
    const result = await this.client.send(new GetCommand({
      TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' }, ConsistentRead: true,
    }));
    const item = result.Item;
    if (!item || typeof item.ttlAt !== 'number' || item.ttlAt <= now ||
        typeof item.revision !== 'string' || !item.encrypted) throw new Error('unavailable');
    if (item.purchaseDeletionState !== undefined && item.purchaseDeletionState !== 'pending_review') throw new Error('unavailable');
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { ConditionCheck: {
          TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' },
          ConditionExpression: 'ttlAt > :now AND revision = :revision',
          ExpressionAttributeValues: { ':now': now, ':revision': item.revision },
        } },
        this.audit(caseNumber, actor, 'view', now),
      ],
    }));
    const decryptAt = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(decryptAt) || decryptAt < now || item.ttlAt <= decryptAt) {
      throw new Error('unavailable');
    }
    const data: unknown = JSON.parse(await this.cipher.decrypt(caseNumber, item.encrypted as ContactCiphertext));
    const returnedAt = Math.floor(this.clock() / 1000);
    if (!Number.isSafeInteger(returnedAt) || returnedAt < decryptAt || item.ttlAt <= returnedAt) {
      throw new Error('unavailable');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('unavailable');
    const content = data as Record<string, unknown>;
    return {
      caseNumber, category: item.category, createdAt: item.createdAt, ttlAt: item.ttlAt,
      status: item.status, revision: item.revision,
      message: content.message, replyTo: content.replyTo, locale: content.locale,
      ...(typeof item.matchedDeviceId === 'string' ? { matchedDeviceId: item.matchedDeviceId } : {}),
      purchaseDeletionState: item.purchaseDeletionState === 'pending_review' ? 'pending_review' : undefined,
      purchaseDeletionReason: item.purchaseDeletionState === 'pending_review' ? 'legal_and_store_review' : undefined,
    };
  }

  async update(caseNumber: string, actor: string, state: 'reviewed' | 'in_progress' | 'completed', expectedRevision: string): Promise<void> {
    const now = Math.floor(this.clock() / 1000);
    if (state === 'completed') {
      await this.completeGeneral(caseNumber, actor, expectedRevision, now);
      return;
    }
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' },
            UpdateExpression: 'SET #status = :state, revision = :newRevision, reviewedAt = if_not_exists(reviewedAt, :now)',
            ConditionExpression: 'revision = :expectedRevision AND ttlAt > :now AND #status <> :completed',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':state': state, ':newRevision': randomUUID(), ':expectedRevision': expectedRevision, ':now': now,
              ':completed': 'completed',
            },
          } },
          this.audit(caseNumber, actor, 'status', now),
        ],
      }));
    } catch (error) {
      if (error instanceof Error && error.name === 'TransactionCanceledException' &&
          'CancellationReasons' in error && Array.isArray(error.CancellationReasons) &&
          error.CancellationReasons[0]?.Code === 'ConditionalCheckFailed') throw new ContactAdminConflict();
      throw error;
    }
  }

  private async completeGeneral(caseNumber: string, actor: string, expectedRevision: string, now: number): Promise<void> {
    const info = await this.caseInfo(caseNumber, true);
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' },
            UpdateExpression: 'SET #status = :completed, revision = :newRevision, completedAt = :now, completedBy = :actor, completedFromRevision = :expectedRevision',
            ConditionExpression: 'revision = :expectedRevision AND ttlAt > :now AND #status <> :completed AND #category <> :privacy',
            ExpressionAttributeNames: { '#status': 'status', '#category': 'category' },
            ExpressionAttributeValues: {
              ':completed': 'completed', ':newRevision': randomUUID(), ':now': now,
              ':actor': actor, ':expectedRevision': expectedRevision, ':privacy': 'privacy_request',
            },
          } },
          ...this.deleteNotices(caseNumber, info.createdAt, now, false),
          this.audit(caseNumber, actor, 'complete', now),
        ],
      }));
    } catch (error) {
      const current = await this.client.send(new GetCommand({
        TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' }, ConsistentRead: true,
      }));
      if (current.Item?.status === 'completed' && current.Item.category !== 'privacy_request' &&
          current.Item.completedBy === actor && current.Item.completedFromRevision === expectedRevision &&
          typeof current.Item.ttlAt === 'number' && current.Item.ttlAt > now) return;
      if (error instanceof Error && error.name === 'TransactionCanceledException' &&
          'CancellationReasons' in error && Array.isArray(error.CancellationReasons) &&
          error.CancellationReasons[0]?.Code === 'ConditionalCheckFailed') throw new ContactAdminConflict();
      throw error;
    }
  }

  async remove(caseNumber: string, actor: string): Promise<void> {
    const now = Math.floor(this.clock() / 1000);
    const info = await this.caseInfo(caseNumber);
    const linked = info.linked;
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { Delete: {
          TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' },
          ConditionExpression: `${linked
            ? 'matchedDeviceId = :device AND codeHash = :hash'
            : 'attribute_exists(pk) AND attribute_not_exists(matchedDeviceId)'} AND ${
            info.purchaseDeletionPending ? 'purchaseDeletionState = :pending AND ttlAt = :ttl' : 'attribute_not_exists(purchaseDeletionState)'
          } AND ${info.purchaseDeletionMetricVersion === 1
            ? 'purchaseDeletionMetricVersion = :metricVersion' : 'attribute_not_exists(purchaseDeletionMetricVersion)'}`,
          ...(linked || info.purchaseDeletionPending ? { ExpressionAttributeValues: {
            ...(linked ? { ':device': linked.deviceId, ':hash': linked.hash } : {}),
            ...(info.purchaseDeletionPending ? { ':pending': 'pending_review', ':ttl': info.ttlAt } : {}),
            ...(info.purchaseDeletionMetricVersion === 1 ? { ':metricVersion': 1 } : {}),
          } } : {}),
        } },
        ...(info.purchaseDeletionPending && info.purchaseDeletionMetricVersion !== 1
          ? [info.ttlAt! <= now ? incrementUnfinishedContactCount(this.table) : markEarlyUnfinishedDeletion(this.table)]
          : []),
        ...(linked ? [this.deleteCode(linked)] : []),
        ...this.deleteNotices(caseNumber, info.createdAt, now),
        this.audit(caseNumber, actor, 'delete', now),
      ],
    }));
  }

  async complete(caseNumber: string, actor: string, result: 'completed' | 'unable_to_verify'): Promise<void> {
    const now = Math.floor(this.clock() / 1000);
    const info = await this.caseInfo(caseNumber);
    const linked = info.linked;
    if (info.purchaseDeletionPending) throw new ContactAdminConflict();
    if (linked && result === 'completed') {
      throw new Error('照合済み匿名記録の処理は未接続です。');
    }
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { Delete: {
          TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' },
          ConditionExpression: `#category = :category AND ttlAt > :now AND attribute_not_exists(purchaseDeletionState) AND ${
            linked ? 'matchedDeviceId = :device AND codeHash = :hash' : 'attribute_not_exists(matchedDeviceId)'
          }`,
          ExpressionAttributeNames: { '#category': 'category' },
          ExpressionAttributeValues: {
            ':category': 'privacy_request', ':now': now,
            ...(linked ? { ':device': linked.deviceId, ':hash': linked.hash } : {}),
          },
        } },
        ...(linked ? [this.deleteCode(linked)] : []),
        ...this.deleteNotices(caseNumber, info.createdAt, now),
        { Put: {
          TableName: this.table,
          Item: {
            pk: `PROOF#${caseNumber}`, sk: 'PROOF', caseNumber, category: 'privacy_request',
            completedAt: now, result, ttlAt: now + 90 * 86_400,
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        } },
        this.audit(caseNumber, actor, 'complete', now),
      ],
    }));
  }

  private async caseInfo(caseNumber: string, missingConflict = false): Promise<{
    createdAt: number; ttlAt?: number; purchaseDeletionPending?: boolean;
    purchaseDeletionMetricVersion?: 1; linked?: { deviceId: string; hash: string };
  }> {
    const result = await this.client.send(new GetCommand({
      TableName: this.table, Key: { pk: `CASE#${caseNumber}`, sk: 'CASE' }, ConsistentRead: true,
    }));
    if (!result.Item) {
      if (missingConflict) throw new ContactAdminConflict();
      throw new Error('unavailable');
    }
    const createdAt: unknown = result.Item.createdAt;
    if (typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt < 0) throw new Error('invalid time');
    if (result.Item.purchaseDeletionState !== undefined && result.Item.purchaseDeletionState !== 'pending_review') {
      throw new Error('invalid purchase deletion state');
    }
    const purchaseDeletionPending = result.Item.purchaseDeletionState === 'pending_review';
    const metricVersion = result.Item.purchaseDeletionMetricVersion;
    if (metricVersion !== undefined && (metricVersion !== 1 || !purchaseDeletionPending)) {
      throw new Error('invalid purchase deletion metric');
    }
    const ttlAt: unknown = result.Item.ttlAt;
    if (purchaseDeletionPending && (typeof ttlAt !== 'number' || !Number.isSafeInteger(ttlAt) || ttlAt <= createdAt)) {
      throw new Error('invalid expiry');
    }
    const deviceId: unknown = result.Item.matchedDeviceId;
    const metric = metricVersion === 1 ? { purchaseDeletionMetricVersion: 1 as const } : {};
    if (deviceId === undefined) return { createdAt, purchaseDeletionPending, ...metric, ...(typeof ttlAt === 'number' ? { ttlAt } : {}) };
    const hash: unknown = result.Item.codeHash;
    if (typeof deviceId !== 'string' || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
      throw new Error('invalid match');
    }
    return { createdAt, purchaseDeletionPending, ...metric, ...(typeof ttlAt === 'number' ? { ttlAt } : {}), linked: { deviceId, hash } };
  }

  private deleteNotices(caseNumber: string, createdAt: number, now: number, includeInitial = true) {
    const start = Math.floor((createdAt + 9 * 3600) / 86_400);
    const end = Math.min(start + 30, Math.floor((now + 9 * 3600) / 86_400));
    if (end < start) throw new Error('invalid time');
    const keys = includeInitial ? ['PENDING'] : [];
    for (let day = start; day <= end; day += 1) {
      keys.push(`REMINDER#${new Date(day * 86_400_000).toISOString().slice(0, 10)}`);
    }
    return keys.map((sk) => ({
      Delete: { TableName: this.table, Key: { pk: `NOTICE#${caseNumber}`, sk } },
    }));
  }

  private deleteCode(linked: { deviceId: string; hash: string }) {
    return { Delete: {
      TableName: this.table, Key: { pk: `CODE#${linked.hash}`, sk: 'CODE' },
      ConditionExpression: 'attribute_not_exists(pk) OR (#used = :yes AND deviceId = :device)',
      ExpressionAttributeNames: { '#used': 'used' },
      ExpressionAttributeValues: { ':yes': true, ':device': linked.deviceId },
    } };
  }
}
