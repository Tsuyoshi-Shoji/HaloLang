import { DecryptCommand, EncryptCommand } from '@aws-sdk/client-kms';
import { expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/client-kms', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/client-kms')>(),
  KMSClient: class {
    send = send;
  },
}));

import { KmsPurchaseReferenceCipher } from '../src/integrations/purchase-reference-cipher.js';

it('KMS encrypt/decrypt は購入参照を固定の暗号化コンテキストで保護する', async () => {
  const ciphertext = Uint8Array.from([1, 2, 3]);
  const cipher = new KmsPurchaseReferenceCipher('arn:aws:kms:ap-northeast-1:123456789012:key/test');
  send.mockReset()
    .mockResolvedValueOnce({ CiphertextBlob: ciphertext })
    .mockResolvedValueOnce({ Plaintext: Buffer.from('opaque-purchase-token') });

  await expect(cipher.encrypt('opaque-purchase-token')).resolves.toEqual(ciphertext);
  const encrypt = send.mock.calls[0]?.[0];
  expect(encrypt).toBeInstanceOf(EncryptCommand);
  expect(encrypt.input).toMatchObject({
    KeyId: 'arn:aws:kms:ap-northeast-1:123456789012:key/test',
    Plaintext: Buffer.from('opaque-purchase-token'),
    EncryptionContext: { purpose: 'halolang-store-purchase-reference', version: '1' },
  });

  await expect(cipher.decrypt(ciphertext)).resolves.toBe('opaque-purchase-token');
  const decrypt = send.mock.calls[1]?.[0];
  expect(decrypt).toBeInstanceOf(DecryptCommand);
  expect(decrypt.input).toMatchObject({
    CiphertextBlob: ciphertext,
    EncryptionContext: { purpose: 'halolang-store-purchase-reference', version: '1' },
  });
});

it('定期照合の識別子は購入参照とは別の暗号化コンテキストを使う', async () => {
  const ciphertext = Uint8Array.from([1, 2, 3]);
  const cipher = new KmsPurchaseReferenceCipher('test-key', 'halolang-reconciliation');
  send.mockReset().mockResolvedValueOnce({ CiphertextBlob: ciphertext })
    .mockResolvedValueOnce({ Plaintext: Buffer.from('identifier') });
  await cipher.encrypt('identifier');
  await cipher.decrypt(ciphertext);
  for (const [command] of send.mock.calls) {
    expect(command.input.EncryptionContext).toEqual({ purpose: 'halolang-reconciliation', version: '1' });
  }
});

it('プラン変更許可 ID は購入参照と分離した暗号化コンテキストを使う', async () => {
  const ciphertext = Uint8Array.from([4, 5, 6]);
  const cipher = new KmsPurchaseReferenceCipher('test-key');
  send.mockReset()
    .mockResolvedValueOnce({ CiphertextBlob: ciphertext })
    .mockResolvedValueOnce({ Plaintext: Buffer.from('one-time-intent') });

  await expect(cipher.encryptIntentToken('one-time-intent')).resolves.toEqual(ciphertext);
  await expect(cipher.decryptIntentToken(ciphertext)).resolves.toBe('one-time-intent');
  for (const [command] of send.mock.calls) {
    expect(command.input.EncryptionContext).toEqual({
      purpose: 'halolang-plan-change-intent',
      version: '1',
    });
  }
});
