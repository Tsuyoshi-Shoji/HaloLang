import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { createContactApi } from '../src/handlers/contact-api.js';
import { DynamoContactStore } from '../src/repositories/contact-repository.js';
import { DynamoContactAdminStore } from '../src/repositories/contact-admin-repository.js';
import { DynamoContactExpiration } from '../src/integrations/contact-expiration.js';
import { DynamoContactGuidanceAttempt } from '../src/integrations/contact-guidance-attempt.js';
import { DynamoContactPurchaseDeletionHold } from '../src/integrations/contact-purchase-deletion-hold.js';
import { DynamoContactReminder } from '../src/integrations/contact-reminders.js';
import type { ContactCipher } from '../src/integrations/contact-cipher.js';

const id = 'd570796b-92c7-41e6-bf13-386ad481278e';
const actor = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
const now = 1_800_000_000;
const cipher: ContactCipher = {
  encrypt: async () => ({ ciphertext: Buffer.of(1), encryptedKey: Buffer.of(2), iv: Buffer.of(3), tag: Buffer.of(4) }),
  decrypt: vi.fn(),
};

beforeEach(() => {
  dbSend.mockReset();
  dbSend.mockResolvedValue({});
});

describe('問い合わせ writer と失効処理の互換性', () => {
  it('現行 writer の全種別の実際のキーを期限削除へ渡す', async () => {
    const api = createContactApi(new DynamoContactStore('contacts'), cipher, 'a'.repeat(32), () => now * 1000);
    const issue = await api({
      method: 'POST', path: '/v1/privacy-request-codes', authenticatedDeviceId: id, body: '{}',
    });
    expect(issue?.statusCode).toBe(201);
    const { requestCode } = JSON.parse(issue!.body) as { requestCode: string };
    const submit = await api({
      method: 'POST', path: '/v1/public/contact', idempotencyKey: id,
      body: JSON.stringify({ category: 'privacy_request', message: 'テスト', replyTo: 'test@example.com', requestCode, locale: 'ja' }),
    });
    expect(submit?.statusCode).toBe(202);
    const { caseNumber } = JSON.parse(submit!.body) as { caseNumber: string };
    const confirm = await api({
      method: 'POST', path: '/v1/privacy-request-confirmations', authenticatedDeviceId: id, idempotencyKey: id,
      body: JSON.stringify({ caseNumber, requestCode }),
    });
    expect(confirm?.statusCode).toBe(200);
    await expect(new DynamoContactReminder('contacts', () => false, () => now * 1000).schedule({
      caseNumber, category: 'privacy_request', status: 'unconfirmed',
      createdAt: now - 8 * 86_400, ttlAt: now + 86_400, revision: id,
    })).resolves.toBe('scheduled');
    await expect(new DynamoContactGuidanceAttempt('contacts', () => now * 1000)
      .claim(caseNumber, actor, id, now + 86_400)).resolves.toMatchObject({ kind: 'claimed' });
    dbSend.mockResolvedValueOnce({ Item: {
      category: 'privacy_request', status: 'in_progress', revision: id, ttlAt: now + 86_400,
      matchedDeviceId: 'private-device', codeHash: 'a'.repeat(64),
    } });
    await new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000).record(caseNumber, actor, id);
    dbSend.mockResolvedValueOnce({ Item: { createdAt: now - 60 } });
    await new DynamoContactAdminStore('contacts', cipher, () => now * 1000)
      .complete(caseNumber, actor, 'unable_to_verify');

    const rows: { pk: string; sk: string; ttlAt: number }[] = [];
    for (const [command] of dbSend.mock.calls) {
      if (!(command instanceof TransactWriteCommand)) continue;
      for (const entry of command.input.TransactItems ?? []) {
        const put = entry.Put?.Item;
        if (typeof put?.pk === 'string' && typeof put.sk === 'string' && typeof put.ttlAt === 'number') {
          rows.push({ pk: put.pk, sk: put.sk, ttlAt: put.ttlAt });
        }
        const update = entry.Update;
        if (update?.Key && (update.Key.pk === 'CONTACT_DAILY' ||
            (typeof update.Key.pk === 'string' && update.Key.pk.startsWith('ISSUANCE#')))) {
          const ttlAt = update.ExpressionAttributeValues?.[':ttl'];
          if (typeof update.Key.pk !== 'string' || typeof update.Key.sk !== 'string' || typeof ttlAt !== 'number') {
            throw new Error('writer の記録が不正です。');
          }
          rows.push({ pk: update.Key.pk, sk: update.Key.sk, ttlAt });
        }
      }
    }
    const types = new Set(rows.map((row) => row.pk.split('#')[0]));
    expect(types).toEqual(new Set(['CASE', 'CODE', 'IDEM', 'ISSUANCE', 'NOTICE', 'AUDIT', 'PROOF', 'GUIDANCE', 'CONTACT_DAILY']));
    const idem = rows.filter((row) => row.pk.startsWith('IDEM#'));
    expect(idem).toHaveLength(2);
    expect(idem[0]?.pk).not.toBe(idem[1]?.pk);
    for (const row of idem) expect(row.pk).toMatch(/^IDEM#[0-9a-f]{64}$/);
    const notices = rows.filter((row) => row.pk.startsWith('NOTICE#'));
    expect(notices.some((row) => row.sk === 'PENDING')).toBe(true);
    expect(notices.some((row) => /^REMINDER#\d{4}-\d{2}-\d{2}$/.test(row.sk))).toBe(true);

    const expiry = Math.max(...rows.map((row) => row.ttlAt));
    dbSend.mockClear();
    dbSend.mockResolvedValueOnce({ Items: rows });
    await expect(new DynamoContactExpiration('contacts', () => expiry * 1000).deletePage())
      .resolves.toEqual({ deleted: rows.length, changed: 0 });
    const deleted = dbSend.mock.calls.slice(1).map(([command]) => {
      expect(command).toBeInstanceOf(DeleteCommand);
      return command.input.Key;
    });
    expect(deleted).toEqual(rows.map(({ pk, sk }) => ({ pk, sk })));
  });
});
