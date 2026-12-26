import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { errors } from '../domain/api-error.js';
import {
  stores, validPurchaseReference, type VerifiedStoreNotification,
} from './store-billing.js';
import type { PurchaseReferenceCipher } from './purchase-reference-cipher.js';

type QueueMessage = {
  readonly store: 'apple' | 'google';
  readonly id: string;
  readonly referenceCiphertext?: string;
};

function validNotification(notification: VerifiedStoreNotification): boolean {
  return stores.includes(notification.store) && notification.id.length > 0 && notification.id.length <= 128 &&
    (notification.reference === undefined || validPurchaseReference(notification.store, notification.reference));
}

export class StoreNotificationQueue {
  constructor(
    private readonly url: string,
    private readonly cipher: PurchaseReferenceCipher,
    private readonly client = new SQSClient({}),
  ) {}

  async enqueue(notification: VerifiedStoreNotification): Promise<void> {
    if (!validNotification(notification)) throw errors.validation();
    const ciphertext = notification.reference === undefined
      ? undefined
      : await this.cipher.encrypt(notification.reference);
    if (notification.reference !== undefined &&
        (!(ciphertext instanceof Uint8Array) || ciphertext.length === 0)) {
      throw errors.unavailable();
    }
    const message: QueueMessage = {
      store: notification.store,
      id: notification.id,
      ...(ciphertext === undefined ? {} : {
        referenceCiphertext: Buffer.from(ciphertext).toString('base64'),
      }),
    };
    const body = JSON.stringify(message);
    if (Buffer.byteLength(body, 'utf8') > 16 * 1024) throw errors.unavailable();
    await this.client.send(new SendMessageCommand({ QueueUrl: this.url, MessageBody: body }));
  }
}

export async function decodeStoreNotification(
  body: string,
  cipher: Pick<PurchaseReferenceCipher, 'decrypt'>,
): Promise<VerifiedStoreNotification> {
  if (Buffer.byteLength(body, 'utf8') > 16 * 1024) throw errors.validation();
  const value: unknown = JSON.parse(body);
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !('store' in value) || !('id' in value) || typeof value.id !== 'string' ||
      Object.keys(value).some((key) => !['store', 'id', 'referenceCiphertext'].includes(key))) {
    throw errors.validation();
  }
  const store = stores.find((candidate) => candidate === value.store);
  if (!store) throw errors.validation();
  let reference: string | undefined;
  if ('referenceCiphertext' in value) {
    if (typeof value.referenceCiphertext !== 'string' ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.referenceCiphertext) ||
        value.referenceCiphertext.length === 0) throw errors.validation();
    const decrypted: unknown = await cipher.decrypt(Buffer.from(value.referenceCiphertext, 'base64'));
    if (typeof decrypted !== 'string' || !validPurchaseReference(store, decrypted)) {
      throw errors.unavailable();
    }
    reference = decrypted;
  }
  const notification: VerifiedStoreNotification = {
    store, id: value.id, ...(reference !== undefined ? { reference } : {}),
  };
  if (!validNotification(notification)) throw errors.validation();
  return notification;
}
