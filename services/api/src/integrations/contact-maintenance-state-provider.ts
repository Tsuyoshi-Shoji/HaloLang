import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { ContactCipher, ContactCiphertext } from './contact-cipher.js';
import type {
  ContactMaintenanceStateProvider, ContactMaintenanceStoredState,
} from './contact-maintenance-checkpoint-runner.js';

const stateKey = { pk: 'MAINTENANCE#CONTACT', sk: 'CHECKPOINT' } as const;
const cipherContext = 'contact-maintenance-checkpoint-v1';

function isBytes(value: unknown, length?: number): value is Uint8Array {
  return value instanceof Uint8Array && value.length > 0 && (length === undefined || value.length === length);
}

function encodeCiphertext(value: ContactCiphertext): Record<keyof ContactCiphertext, string> {
  if (!isBytes(value.encryptedKey) || !isBytes(value.iv, 12) ||
      !isBytes(value.ciphertext) || !isBytes(value.tag, 16)) {
    throw new Error('問い合わせ処理のcheckpoint暗号化に失敗しました。');
  }
  return {
    encryptedKey: Buffer.from(value.encryptedKey).toString('base64'),
    iv: Buffer.from(value.iv).toString('base64'),
    ciphertext: Buffer.from(value.ciphertext).toString('base64'),
    tag: Buffer.from(value.tag).toString('base64'),
  };
}

function decodePart(value: unknown, length?: number): Uint8Array {
  if (typeof value !== 'string' || value.length === 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('問い合わせ処理のcheckpoint暗号文が不正です。');
  }
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value || decoded.length === 0 ||
      (length !== undefined && decoded.length !== length)) {
    throw new Error('問い合わせ処理のcheckpoint暗号文が不正です。');
  }
  return decoded;
}

function decodeCiphertext(value: unknown): ContactCiphertext {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 4 ||
      Object.keys(value).some((key) => !['encryptedKey', 'iv', 'ciphertext', 'tag'].includes(key))) {
    throw new Error('問い合わせ処理のcheckpoint暗号文が不正です。');
  }
  const ciphertext = value as Record<string, unknown>;
  return {
    encryptedKey: decodePart(ciphertext.encryptedKey),
    iv: decodePart(ciphertext.iv, 12),
    ciphertext: decodePart(ciphertext.ciphertext),
    tag: decodePart(ciphertext.tag, 16),
  };
}

export class DynamoContactMaintenanceStateProvider implements ContactMaintenanceStateProvider {
  private readonly client: DynamoDBDocumentClient;

  constructor(
    private readonly table: string,
    private readonly cipher: ContactCipher,
    client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  ) {
    this.client = client;
  }

  async initialize(): Promise<boolean> {
    const state: ContactMaintenanceStoredState = { revision: randomUUID(), phase: 'idle' };
    const encrypted = encodeCiphertext(await this.cipher.encrypt(cipherContext, JSON.stringify(state)));
    try {
      await this.client.send(new PutCommand({
        TableName: this.table,
        Item: { ...stateKey, revision: state.revision, encrypted },
        ConditionExpression: 'attribute_not_exists(pk)',
      }));
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
      throw new Error('問い合わせ処理のcheckpointを初期化できませんでした。', { cause: error });
    }
  }

  async read(): Promise<unknown> {
    let result;
    try {
      result = await this.client.send(new GetCommand({
        TableName: this.table, Key: stateKey, ConsistentRead: true,
      }));
    } catch {
      throw new Error('問い合わせ処理のcheckpointを読み取れませんでした。');
    }
    const item = result.Item;
    if (!item || item.pk !== stateKey.pk || item.sk !== stateKey.sk ||
        Object.keys(item).length !== 4 ||
        Object.keys(item).some((key) => !['pk', 'sk', 'revision', 'encrypted'].includes(key)) ||
        typeof item.revision !== 'string' || !item.encrypted) {
      throw new Error('問い合わせ処理のcheckpointが欠落または不正です。');
    }
    const ciphertext = decodeCiphertext(item.encrypted);
    let plaintext: string;
    try {
      plaintext = await this.cipher.decrypt(cipherContext, ciphertext);
    } catch (error) {
      throw new Error('問い合わせ処理のcheckpointを復号できません。', { cause: error });
    }
    let state: unknown;
    try {
      state = JSON.parse(plaintext);
    } catch {
      throw new Error('問い合わせ処理のcheckpoint形式が不正です。');
    }
    if (!state || typeof state !== 'object' || Array.isArray(state) ||
        !('revision' in state) || state.revision !== item.revision) {
      throw new Error('問い合わせ処理のcheckpoint revisionが一致しません。');
    }
    return state;
  }

  async compareAndSwap(expectedRevision: string, next: ContactMaintenanceStoredState): Promise<boolean> {
    if (!expectedRevision || !next || typeof next.revision !== 'string' || !next.revision) {
      throw new Error('問い合わせ処理のcheckpoint更新値が不正です。');
    }
    const encrypted = encodeCiphertext(await this.cipher.encrypt(cipherContext, JSON.stringify(next)));
    try {
      await this.client.send(new PutCommand({
        TableName: this.table,
        Item: { ...stateKey, revision: next.revision, encrypted },
        ConditionExpression: 'attribute_exists(pk) AND revision = :expected',
        ExpressionAttributeValues: { ':expected': expectedRevision },
      }));
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
      throw new Error('問い合わせ処理のcheckpoint更新結果が不明です。', { cause: error });
    }
  }
}
