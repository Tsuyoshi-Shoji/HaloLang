import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DecryptCommand, GenerateDataKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { errors } from '../domain/api-error.js';

export interface ContactCiphertext {
  readonly encryptedKey: Uint8Array;
  readonly iv: Uint8Array;
  readonly ciphertext: Uint8Array;
  readonly tag: Uint8Array;
}

export interface ContactCipher {
  encrypt(caseNumber: string, value: string): Promise<ContactCiphertext>;
  decrypt(caseNumber: string, value: ContactCiphertext): Promise<string>;
}

export class KmsContactCipher implements ContactCipher {
  private readonly client = new KMSClient({});

  constructor(private readonly keyArn: string) {}

  private context(caseNumber: string) {
    return { purpose: 'halolang-contact', version: '1', caseNumber };
  }

  async encrypt(caseNumber: string, value: string): Promise<ContactCiphertext> {
    let key: Uint8Array | undefined;
    try {
      const result = await this.client.send(new GenerateDataKeyCommand({
        KeyId: this.keyArn, KeySpec: 'AES_256', EncryptionContext: this.context(caseNumber),
      }));
      key = result.Plaintext;
      if (!key || key.length !== 32 || !result.CiphertextBlob) throw errors.unavailable();
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(caseNumber, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return { encryptedKey: result.CiphertextBlob, iv, ciphertext, tag: cipher.getAuthTag() };
    } catch {
      throw errors.unavailable();
    } finally {
      key?.fill(0);
    }
  }

  async decrypt(caseNumber: string, value: ContactCiphertext): Promise<string> {
    let key: Uint8Array | undefined;
    try {
      const result = await this.client.send(new DecryptCommand({
        KeyId: this.keyArn, CiphertextBlob: value.encryptedKey, EncryptionContext: this.context(caseNumber),
      }));
      key = result.Plaintext;
      if (!key || key.length !== 32) throw errors.unavailable();
      const decipher = createDecipheriv('aes-256-gcm', key, value.iv);
      decipher.setAAD(Buffer.from(caseNumber, 'utf8'));
      decipher.setAuthTag(value.tag);
      return Buffer.concat([decipher.update(value.ciphertext), decipher.final()]).toString('utf8');
    } catch {
      throw errors.unavailable();
    } finally {
      key?.fill(0);
    }
  }
}
