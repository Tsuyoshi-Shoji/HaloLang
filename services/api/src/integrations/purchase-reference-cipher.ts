import {
  DecryptCommand,
  EncryptCommand,
  KMSClient,
} from '@aws-sdk/client-kms';
import { errors } from '../domain/api-error.js';

export interface PurchaseReferenceCipher {
  encrypt(reference: string): Promise<Uint8Array>;
  decrypt(ciphertext: Uint8Array): Promise<string>;
}

export interface PlanChangeIntentCipher {
  encryptIntentToken(token: string): Promise<Uint8Array>;
  decryptIntentToken(ciphertext: Uint8Array): Promise<string>;
}

export class KmsPurchaseReferenceCipher
  implements PurchaseReferenceCipher, PlanChangeIntentCipher {
  private readonly client = new KMSClient({});

  constructor(
    private readonly keyArn: string,
    private readonly purpose: 'halolang-store-purchase-reference' | 'halolang-reconciliation' =
      'halolang-store-purchase-reference',
  ) {}

  async encrypt(reference: string): Promise<Uint8Array> {
    return this.encryptWithPurpose(reference, this.purpose);
  }

  async decrypt(ciphertext: Uint8Array): Promise<string> {
    return this.decryptWithPurpose(ciphertext, this.purpose);
  }

  async encryptIntentToken(token: string): Promise<Uint8Array> {
    return this.encryptWithPurpose(token, 'halolang-plan-change-intent');
  }

  async decryptIntentToken(ciphertext: Uint8Array): Promise<string> {
    return this.decryptWithPurpose(ciphertext, 'halolang-plan-change-intent');
  }

  private async encryptWithPurpose(
    value: string,
    purpose: 'halolang-store-purchase-reference' | 'halolang-reconciliation' | 'halolang-plan-change-intent',
  ): Promise<Uint8Array> {
    try {
      const { CiphertextBlob } = await this.client.send(new EncryptCommand({
        KeyId: this.keyArn,
        Plaintext: Buffer.from(value, 'utf8'),
        EncryptionContext: { purpose, version: '1' },
      }));
      if (!CiphertextBlob) throw errors.unavailable();
      return CiphertextBlob;
    } catch {
      throw errors.unavailable();
    }
  }

  private async decryptWithPurpose(
    ciphertext: Uint8Array,
    purpose: 'halolang-store-purchase-reference' | 'halolang-reconciliation' | 'halolang-plan-change-intent',
  ): Promise<string> {
    try {
      const { Plaintext } = await this.client.send(new DecryptCommand({
        CiphertextBlob: ciphertext,
        EncryptionContext: { purpose, version: '1' },
      }));
      if (!Plaintext) throw errors.unavailable();
      return Buffer.from(Plaintext).toString('utf8');
    } catch {
      throw errors.unavailable();
    }
  }
}
