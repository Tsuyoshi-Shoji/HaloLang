import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { isUuid } from '../domain/chat-request.js';
import { errors } from '../domain/api-error.js';
import type { PurchaseReferenceCipher } from './purchase-reference-cipher.js';
import type { SubscriptionRepository } from '../repositories/subscription-repository.js';
import {
  advanceReconciliationCursor, decodeReconciliationCursor, type ReconciliationCursorState,
} from './store-reconciliation-cursor.js';

type Message =
  | { readonly kind: 'scan'; readonly encrypted?: string }
  | { readonly kind: 'batch'; readonly subjects: readonly string[]; readonly cursor?: string };

function isCiphertext(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 12_000 &&
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value);
}

export class StoreReconciliation {
  constructor(
    private readonly table: string,
    private readonly queueUrl: string,
    private readonly cipher: PurchaseReferenceCipher,
    private readonly subscriptions: Pick<SubscriptionRepository, 'plan'>,
    private readonly database = DynamoDBDocumentClient.from(new DynamoDBClient({})),
    private readonly queue = new SQSClient({}),
  ) {}

  async start(): Promise<void> {
    await this.send({ kind: 'scan' });
  }

  async process(value: unknown): Promise<boolean> {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !('kind' in value)) return false;
    if (value.kind === 'batch') {
      if (Object.keys(value).some((key) => !['kind', 'subjects', 'cursor'].includes(key)) ||
          !('subjects' in value) || !Array.isArray(value.subjects) ||
          value.subjects.length === 0 || value.subjects.length > 25 ||
          !value.subjects.every(isCiphertext) ||
          ('cursor' in value && !isCiphertext(value.cursor))) throw errors.validation();
      const [first, ...remaining] = value.subjects;
      const subject = await this.cipher.decrypt(Buffer.from(first, 'base64'));
      if (!isUuid(subject)) throw errors.validation();
      await this.subscriptions.plan(subject, 'apple');
      await this.subscriptions.plan(subject, 'google');
      const cursor = 'cursor' in value && isCiphertext(value.cursor) ? value.cursor : undefined;
      if (remaining.length > 0) {
        await this.send({ kind: 'batch', subjects: remaining, ...(cursor ? { cursor } : {}) });
      } else if (cursor) {
        await this.send({ kind: 'scan', encrypted: cursor });
      } else {
        this.complete();
      }
      return true;
    }
    if (value.kind !== 'scan' ||
        Object.keys(value).some((key) => key !== 'kind' && key !== 'encrypted')) throw errors.validation();
    let cursor: ReconciliationCursorState | undefined;
    if ('encrypted' in value) {
      if (!isCiphertext(value.encrypted)) throw errors.validation();
      const decrypted: unknown = await this.cipher.decrypt(Buffer.from(value.encrypted, 'base64'));
      if (typeof decrypted !== 'string') throw errors.unavailable();
      cursor = decodeReconciliationCursor(decrypted);
    }
    const page = await this.database.send(new ScanCommand({
      TableName: this.table,
      ConsistentRead: true,
      FilterExpression: 'begins_with(pk, :owner) AND begins_with(sk, :subscription)',
      ProjectionExpression: 'pk',
      ExpressionAttributeValues: { ':owner': 'OWNER#device:', ':subscription': 'SUBSCRIPTION#' },
      Limit: 25,
      ...(cursor ? { ExclusiveStartKey: cursor.current } : {}),
    }));
    if (page.Items !== undefined && !Array.isArray(page.Items)) throw errors.unavailable();
    const subjects = new Set<string>();
    for (const item of page.Items ?? []) {
      const subject = typeof item.pk === 'string' && item.pk.startsWith('OWNER#device:')
        ? item.pk.slice('OWNER#device:'.length) : undefined;
      if (!isUuid(subject)) throw errors.unavailable();
      subjects.add(subject);
    }
    const nextPlaintext = advanceReconciliationCursor(cursor, page.LastEvaluatedKey);
    const nextCursor = nextPlaintext === undefined ? undefined : await this.encrypt(nextPlaintext);
    if (subjects.size > 0) {
      const encryptedSubjects: string[] = [];
      for (const subject of subjects) encryptedSubjects.push(await this.encrypt(subject));
      await this.send({ kind: 'batch', subjects: encryptedSubjects, ...(nextCursor ? { cursor: nextCursor } : {}) });
    } else if (nextCursor) {
      await this.send({ kind: 'scan', encrypted: nextCursor });
    } else {
      this.complete();
    }
    return true;
  }

  private async encrypt(value: string): Promise<string> {
    const encrypted: unknown = await this.cipher.encrypt(value);
    if (!(encrypted instanceof Uint8Array) || encrypted.length === 0) throw errors.unavailable();
    const encoded = Buffer.from(encrypted).toString('base64');
    if (!isCiphertext(encoded)) throw errors.unavailable();
    return encoded;
  }

  private async send(message: Message): Promise<void> {
    const body = JSON.stringify(message);
    if (Buffer.byteLength(body, 'utf8') > 16 * 1024) throw errors.unavailable();
    await this.queue.send(new SendMessageCommand({ QueueUrl: this.queueUrl, MessageBody: body }));
  }

  private complete(): void {
    console.info(JSON.stringify({ event: 'store_reconciliation_completed' }));
  }
}
